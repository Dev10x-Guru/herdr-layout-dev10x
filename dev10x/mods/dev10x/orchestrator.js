import { exec, home, knownAgents, run, spaces } from "herdr";

// The Orchestrator: one Claude session that runs in the person's knowledge base and keeps track
// of every other session on this machine. Its folder is the person's choice, kept outside the
// mod so an update never overwrites it.
// NAME is the Claude session's name too (`claude --name`), unique on the machine; others
// may call it by NICKNAME, which it announces as its bus callsign.
export const NAME = "orchestrator";
export const NICKNAME = "DJ";
export const SETTINGS = () => `${home()}/.config/herdr-app/dev10x/orchestrator.json`;
export const BUS_PLUGIN = "dev10x-comm@Dev10x-Guru";
export const BUS_INSTALL = [
  "claude plugin marketplace add Dev10x-Guru/dev10x-claude",
  `claude plugin install ${BUS_PLUGIN}`,
].join("\n");
export const OBSIDIAN_DOWNLOAD = "https://obsidian.md/download";
const CLOUD_DRIVES = ["GDrive", "Google Drive", "Dropbox", "OneDrive", "pCloudDrive", "Nextcloud", "Library/CloudStorage/*"];

const PROMPT = [
  "You are the Orchestrator of this desk. Other Claude Code sessions on this machine do the work;",
  "you keep track of them, pass messages between them and me, and keep this folder, my knowledge",
  "base, as the shared record. Do not change code in their repos yourself.",
  `Your session name is "${NAME}"; keep it, as other sessions find you by it. They may`,
  `also call you "${NICKNAME}" for short: answer to both.`,
  "",
  "1. See who is working: `hc ls` lists every terminal session; ListAgents lists the Claude",
  "   sessions SendMessage can reach. Prefer SendMessage when it reaches a session.",
  "2. Join a message bus for the sessions SendMessage cannot reach. If the dev10x-comm plugin is",
  `   installed, run \`/dev10x-comm:bus start ${NAME} ${NAME}\` with the callsign "${NICKNAME}".`,
  "   If another bus is set up",
  "   on this machine, use that instead. If there is none, tell me and propose installing",
  `   dev10x bus (\`${BUS_INSTALL.replace("\n", "` then `")}\`); install only after I say yes.`,
  "3. Then tell me in a few lines which sessions wait on me, and wait for my instructions.",
].join("\n");

const quoted = (path) => `'${path.replace(/'/g, "'\\''")}'`;

export async function loadSettings() {
  const r = await exec("cat", [SETTINGS()]).catch(() => null);
  if (r?.code !== 0) return { kb: "" };
  try {
    return { kb: "", ...JSON.parse(r.stdout) };
  } catch (e) {
    console.log(`dev10x orchestrator: ${SETTINGS()}: ${e}`);
    return { kb: "" };
  }
}

export async function saveSettings(settings) {
  const text = `${JSON.stringify(settings, null, 2)}\n`;
  const r = await exec("sh", ["-c", 'mkdir -p "$(dirname "$1")" && printf %s "$2" > "$1"', "save", SETTINGS(), text]);
  if (r?.code !== 0) throw new Error(r?.stderr?.trim() || "Could not save the settings");
}

// What is in place for the Orchestrator: the folder, the bus, Obsidian and the cloud drives
// a new vault could live in.
export async function checkSetup(kb) {
  const sh = async (script, ...args) => (await exec("sh", ["-c", script, "check", ...args]).catch(() => null))?.stdout?.trim() ?? "";
  const [folder, bus, obsidian, clouds] = await Promise.all([
    kb ? sh('[ -d "$1/.obsidian" ] && echo vault || { [ -d "$1" ] && echo folder; }', kb) : "",
    sh('ls -d "$HOME"/.claude/plugins/cache/*/dev10x-comm/*/skills/bus 2>/dev/null | head -n 1'),
    sh("command -v obsidian"),
    sh(`cd "$HOME" && for d in ${CLOUD_DRIVES.map((d) => (d.includes("*") ? d : quoted(d))).join(" ")}; do [ -d "$d" ] && echo "$HOME/$d"; done`),
  ]);
  return {
    folder: folder || null,
    bus: Boolean(bus),
    obsidian: Boolean(obsidian),
    clouds: clouds.split("\n").filter(Boolean),
  };
}

// Makes an empty Obsidian vault: a folder with `.obsidian` in it, which Obsidian opens as one.
export async function createVault(path) {
  const r = await exec("mkdir", ["-p", `${path}/.obsidian`]);
  if (r?.code !== 0) throw new Error(r?.stderr?.trim() || `Could not create ${path}`);
}

export const orchestratorSpace = () => spaces().find((s) => s.named && s.name === NAME && !s.machine) ?? null;

// Shows the running Orchestrator, or starts one in the knowledge base.
export async function openOrchestrator(kb) {
  const running = orchestratorSpace();
  if (running) return run("space.select", { id: running.id });
  const agents = await knownAgents().catch(() => []);
  const claude = agents.find((a) => a.key === "claude" && a.installed);
  if (!claude) throw new Error("Claude Code is not installed");
  run("space.new", { name: NAME, folder: kb, argv: [...claude.run, "--name", NAME], task: PROMPT });
}
