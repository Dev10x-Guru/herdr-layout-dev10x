import { exec, hc, panes, setShared, shared } from "herdr";

const KEY = "dev10x.fleet";
const EMPTY = { byAddress: {}, elsewhere: [], at: 0, error: null };

// Claude Code started in a shell reports nothing to Herdr, so its status comes from
// `claude agents --json`, the list the Overwatch daemon reads.
export const STATUS = { waiting: "blocked", busy: "working", idle: "idle" };

export const fleet = () => shared(KEY) ?? EMPTY;

export const sessionAt = (address) => fleet().byAddress[address] ?? null;

const localClaude = (p) => p.terminal && !p.terminal.includes("/") && p.program?.key === "claude";

function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function terminalAt(address) {
  const r = await hc(["get", address]).catch(() => null);
  return r?.code === 0 ? parsed(r.stdout) : null;
}

// The session a terminal ran is kept as a core label: after a reboot core gives the terminal
// a fresh shell at the same address, labels included, and the session can be resumed there.
const SESSION_LABEL = "dev10x.claude-session";
const SHELLS = new Set(["fish", "bash", "zsh", "sh", "nu", "pwsh"]);
const SESSION_ID = /^[0-9a-f-]{36}$/;
let linkedBefore = new Set();
let swept = false;

const label = (address, value) => hc(["label", address, `${SESSION_LABEL}=${value}`]).catch(() => null);

// Once per load: a shell whose terminal last ran a session that runs nowhere now resumes it.
async function resumeLost(running) {
  const shells = panes().filter((p) => p.terminal && !p.terminal.includes("/") && p.program?.key !== "claude");
  for (const p of shells) {
    const t = await terminalAt(p.terminal);
    const id = t?.labels?.[SESSION_LABEL];
    if (!id || !SESSION_ID.test(id) || running.has(id) || !SHELLS.has(t.foreground?.name)) continue;
    await hc(["send", p.terminal, `claude --resume ${id}`]).catch(() => null);
  }
}

// A session Herdr started from a tab's argv runs under the `fish -ic` wrapper that
// stays the terminal's foreground process, so the session's parent pid is what matches.
async function parentsOf(pids) {
  const r = await exec("ps", ["-o", "pid=,ppid=", "-p", pids.join(",")]).catch(() => null);
  const parents = new Map();
  for (const line of r?.code === 0 ? r.stdout.split("\n") : []) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid) parents.set(pid, ppid);
  }
  return parents;
}

function publish(next) {
  const { at: _at, ...now } = next;
  const { at: _was, ...was } = fleet();
  const sameMinute = Math.floor(next.at / 60000) === Math.floor(fleet().at / 60000);
  if (sameMinute && JSON.stringify(now) === JSON.stringify(was)) return;
  setShared(KEY, next);
}

// Only the process id ties a session to its terminal: several sessions share one folder,
// and most running sessions live outside this window.
export async function refreshFleet() {
  const r = await exec("claude", ["agents", "--json"]).catch((e) => ({ code: 1, stderr: String(e) }));
  const sessions = r.code === 0 ? parsed(r.stdout) : null;
  if (!sessions) {
    publish({ ...fleet(), at: Date.now(), error: r.stderr?.trim() || "claude agents failed" });
    return;
  }
  const byPid = new Map(sessions.map((s) => [s.pid, s]));
  const parents = sessions.length ? await parentsOf(sessions.map((s) => s.pid)) : new Map();
  const byParent = new Map(sessions.map((s) => [parents.get(s.pid), s]).reverse());
  const byAddress = {};
  const here = new Set();
  for (const p of panes().filter(localClaude)) {
    const t = await terminalAt(p.terminal);
    const pid = t?.foreground?.pid ?? null;
    const session = byPid.get(pid) ?? byParent.get(pid);
    if (!session) continue;
    byAddress[p.terminal] = session;
    here.add(session.sessionId);
    if (t.labels?.[SESSION_LABEL] !== session.sessionId) await label(p.terminal, session.sessionId);
  }
  // A session that ended while the window watched was closed on purpose: forget it.
  for (const address of linkedBefore) {
    if (!byAddress[address] && !panes().some((p) => p.terminal === address && p.program?.key === "claude")) {
      await label(address, "");
    }
  }
  linkedBefore = new Set(Object.keys(byAddress));
  if (!swept) {
    swept = true;
    await resumeLost(new Set(sessions.map((s) => s.sessionId)));
  }
  publish({ byAddress, elsewhere: sessions.filter((s) => !here.has(s.sessionId)), at: Date.now(), error: null });
}
