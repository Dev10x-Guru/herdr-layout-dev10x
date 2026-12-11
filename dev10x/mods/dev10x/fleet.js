import { exec, hc, panes, setShared, shared } from "herdr";

const KEY = "dev10x.fleet";
const EMPTY = { byAddress: {}, elsewhere: [], at: 0, error: null };

// Claude Code started in a shell reports nothing to Herdr, so its status comes from
// `claude agents --json`, the list the Overwatch daemon reads.
export const STATUS = { waiting: "blocked", busy: "working", idle: "idle" };

// shared() hands back a fresh copy of every session each call, and a render asks per pane,
// so one read serves a whole render. The fleet changes every few seconds at most.
const FRESH_MS = 250;
let snapshot = null;
let snapshotAt = 0;

export function fleet() {
  const now = Date.now();
  if (!snapshot || now - snapshotAt > FRESH_MS) {
    snapshot = shared(KEY) ?? EMPTY;
    snapshotAt = now;
  }
  return snapshot;
}

export const sessionAt = (address) => fleet().byAddress[address] ?? null;

const isLocal = (address) => !!address && !address.includes("/");
const localClaude = (p) => isLocal(p.terminal) && p.program?.key === "claude";

// Gemini CLI lists no sessions the way `claude agents` does: a terminal running it is a session,
// and its status is the glyph Gemini puts first in the terminal title (ui.showStatusInTitle).
export const isGemini = (p) => p?.program?.key === "gemini";
const GEMINI_TITLE = [["✋", "blocked"], ["✦", "working"], ["◇", "idle"]];
export function geminiStatus(p) {
  const title = isGemini(p) ? p.title?.trim() ?? "" : "";
  return GEMINI_TITLE.find(([glyph]) => title.startsWith(glyph))?.[1] ?? null;
}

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
// The name says claude from before Gemini; it stays so terminals labeled then still resume.
const SESSION_LABEL = "dev10x.claude-session";
const SHELLS = new Set(["fish", "bash", "zsh", "sh", "nu", "pwsh"]);
const SESSION_ID = /^[0-9a-f-]{36}$/;
// A Gemini terminal is labeled with this instead of an id: Gemini resumes the newest session of
// the folder it starts in, so only one lost Gemini terminal per folder is resumed.
const GEMINI = "gemini";
const GEMINI_RESUME = "gemini --resume latest";
const RESUME_GAP_S = "1";
// Terminals linked to a session since this load, and terminals already looked at for a lost one.
const linked = new Map();
const checked = new Set();
// The session process last found in each terminal, so a tick only looks up terminals that changed.
const bound = new Map();

const label = (address, value) => hc(["label", address, `${SESSION_LABEL}=${value}`]).catch(() => null);
const isShell = (t) => SHELLS.has(t?.foreground?.name);

// A session that ended while the layout watched was ended on purpose: its terminal forgets it.
async function forgetEnded(live) {
  for (const address of [...linked.keys()]) {
    if (live.has(address)) continue;
    const t = await terminalAt(address);
    if (t && !isShell(t)) continue;
    if (t) await label(address, "");
    linked.delete(address);
    bound.delete(address);
  }
}

// A terminal first seen as a shell that still names a session from before this load lost it to a
// reboot or crash: resume it there, unless it already runs somewhere. A terminal with no session
// label is looked at once; one with a label until it shows a shell, since right after start Herdr
// may not know what runs in it yet.
function resumeCommand(id, running) {
  if (id === GEMINI) return GEMINI_RESUME;
  return id && SESSION_ID.test(id) && !running.has(id) ? `claude --resume ${id}` : null;
}

async function resumeLost(running) {
  let resumed = 0;
  const geminiFolders = new Set();
  for (const p of panes()) {
    const address = p.terminal;
    if (!isLocal(address) || checked.has(address) || linked.has(address)) continue;
    const t = await terminalAt(address);
    if (!t) continue;
    const id = t.labels?.[SESSION_LABEL];
    if (id && !isShell(t)) continue;
    checked.add(address);
    const command = resumeCommand(id, running);
    if (!command) continue;
    if (id === GEMINI) {
      if (geminiFolders.has(p.cwd)) continue;
      geminiFolders.add(p.cwd);
    }
    // Spaced like the Herdr CLI's startup_per_agent_delay_ms, so a reboot doesn't start every agent at once.
    if (resumed++) await exec("sleep", [RESUME_GAP_S]).catch(() => null);
    const sent = await hc(["send", address, command]).catch(() => null);
    if (sent?.code !== 0) checked.delete(address);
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

// Claude's peer address is "<name> [<ref>]", the ref being sha256("session:" + its messaging socket)
// cut to 6 hex chars, as ListAgents and the Claude statusline show it.
const refs = new Map();
const REF_SCRIPT = 'p=$(jq -r ".messagingSocketPath // empty" "$HOME/.claude/sessions/$1.json") && [ -n "$p" ] '
  + '&& printf "session:%s" "$p" | sha256sum | cut -c1-6';

async function refOf(pid) {
  if (!refs.has(pid)) {
    const r = await exec("sh", ["-c", REF_SCRIPT, "ref", String(pid)]).catch(() => null);
    const ref = r?.code === 0 ? r.stdout.trim() : "";
    if (!ref) return null;
    refs.set(pid, ref);
  }
  return refs.get(pid);
}

export const peerName = (session) => (session?.ref ? `${session.name} [${session.ref}]` : session?.name ?? null);

function publish(next) {
  const { at: _at, ...now } = next;
  const { at: _was, ...was } = fleet();
  const sameMinute = Math.floor(next.at / 60000) === Math.floor(fleet().at / 60000);
  if (sameMinute && JSON.stringify(now) === JSON.stringify(was)) return;
  setShared(KEY, next);
  snapshot = next;
  snapshotAt = Date.now();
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
    // A terminal keeps its session while that process lives: no `hc get` per terminal per tick.
    const kept = bound.get(p.terminal);
    const same = kept && sessions.find((s) => s.sessionId === kept.id && s.pid === kept.pid);
    if (same) {
      byAddress[p.terminal] = { ...same, ref: await refOf(same.pid) };
      here.add(same.sessionId);
      continue;
    }
    const t = await terminalAt(p.terminal);
    const pid = t?.foreground?.pid ?? null;
    const session = byPid.get(pid) ?? byParent.get(pid);
    if (!session) continue;
    byAddress[p.terminal] = { ...session, ref: await refOf(session.pid) };
    here.add(session.sessionId);
    linked.set(p.terminal, session.sessionId);
    bound.set(p.terminal, { id: session.sessionId, pid: session.pid });
    checked.add(p.terminal);
    if (t.labels?.[SESSION_LABEL] !== session.sessionId) await label(p.terminal, session.sessionId);
  }
  const live = new Set(Object.keys(byAddress));
  for (const p of panes().filter((g) => isLocal(g.terminal) && isGemini(g))) {
    live.add(p.terminal);
    if (linked.get(p.terminal) === GEMINI) continue;
    linked.set(p.terminal, GEMINI);
    checked.add(p.terminal);
    await label(p.terminal, GEMINI);
  }
  await forgetEnded(live);
  await resumeLost(new Set(sessions.map((s) => s.sessionId)));
  publish({ byAddress, elsewhere: sessions.filter((s) => !here.has(s.sessionId)), at: Date.now(), error: null });
}
