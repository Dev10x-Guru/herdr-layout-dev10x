// The desk daemon (deskd, dev10x/deskd) is this mod's backend. It keeps PRs, session recaps
// and herdr-core terminals in SQLite, refreshes them itself and pushes every change over a
// WebSocket. A part opens a Desk, draws from desk.state, and tells the daemon what it shows
// with Watch. Without the daemon a part reads things itself, as before.
import { WebSocket } from "websocket";
import { readFile } from "fs/promises";
import { exec, home } from "herdr";

const RUNTIME = () => `${home()}/.config/herdr-app/dev10x/deskd.json`;
const BINARY = () => `${home()}/.local/bin/dev10x-deskd`;
const RETRY_S = ["1", "2", "5", "10"];
// The mod starts the daemon itself only after the systemd unit had time to come up.
const START_AFTER = 2;

export const PULL_REQUESTS = "pullRequests";
export const RECAPS = "recaps";
export const SESSIONS = "sessions";
export const TERMINALS = "terminals";

const open = new Set();

// Any part's connection serves every part in this copy: one Watch is enough.
export const onlineDesk = () => [...open].find((d) => d.online) ?? null;

// With the systemd unit installed, systemd owns the daemon: a copy the mod started would hold
// the port and keep the unit from ever coming up. Without it, herdr-core runs the daemon in a
// terminal that outlives the window, unlike a child of the mod; --rm drops it once the
// daemon exits, and the name keeps it to one.
const UNIT = "dev10x-deskd.service";

async function startDaemon() {
  const unit = await exec("systemctl", ["--user", "is-enabled", UNIT]).catch(() => null);
  if (unit?.code === 0) {
    await exec("systemctl", ["--user", "start", UNIT]).catch(() => null);
    return;
  }
  const r = await exec("test", ["-x", BINARY()]).catch(() => null);
  if (r?.code !== 0) return;
  await exec("hc", ["run", "--bg", "--rm", "--no-parent", "--no-notify", "--name", "dev10x-deskd",
    "--label", "dev10x.deskd=1", "--", BINARY()]).catch(() => null);
}

export class Desk {
  constructor() {
    this.state = null;
    this.online = false;
    this.socket = null;
    this.next = 1;
    open.add(this);
  }

  // A part re-renders only for changes to the collections it draws.
  start(cx, onOnline, collections) {
    this.drawn = new Set(collections);
    cx.spawn(async (cx) => {
      for (let failed = 0; ; failed++) {
        try {
          await this.follow(cx, onOnline);
          failed = 0;
        } catch {
          // Down or restarting: draw what we have and try again.
        }
        this.socket = null;
        if (this.online) {
          this.online = false;
          cx.notify();
        }
        if (failed === START_AFTER) await startDaemon();
        await exec("sleep", [RETRY_S[Math.min(failed, RETRY_S.length - 1)]]).catch(() => null);
      }
    });
  }

  // The token changes with every daemon start, so the runtime file is read on each connect.
  async follow(cx, onOnline) {
    const info = JSON.parse(await readFile(RUNTIME(), "utf8"));
    const socket = await WebSocket.connect(`ws://127.0.0.1:${info.port}/ws`);
    await socket.write(JSON.stringify({ type: "hello", token: info.token }));
    this.socket = socket;
    for (;;) {
      const raw = await socket.read();
      if (raw == null || raw === "") throw new Error("deskd closed the connection");
      const msg = JSON.parse(String(raw));
      if (msg.type === "snapshot") {
        this.state = msg.state;
        this.online = true;
        onOnline?.(cx);
      } else if (msg.type === "event") {
        let drawn = false;
        for (const p of msg.patches) {
          const collection = (this.state[p.c] ??= {});
          if (p.v === null) delete collection[p.k];
          else collection[p.k] = p.v;
          drawn ||= this.drawn.has(p.c);
        }
        if (!drawn) continue;
      } else {
        continue;
      }
      cx.notify();
    }
  }

  send(name, data = {}) {
    this.socket?.write(JSON.stringify({ type: "command", id: this.next++, name, data })).catch(() => null);
  }

  // undefined: the daemon has not looked yet; null: the branch has no PR.
  pr(cwd, branch) {
    const entry = this.state?.pullRequests?.[`${cwd}\n${branch}`];
    return entry ? entry.pr : undefined;
  }

  recap(path) {
    return path ? this.state?.recaps?.[path] ?? null : null;
  }
}
