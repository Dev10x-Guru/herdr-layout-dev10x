import { exec, home } from "herdr";

// Where a ticket ID links to. Rules are tried in order; the first whose `match` finds the ID wins,
// and `url` gets $0 (the whole match), $1… (its groups) and {repo} (the folder's GitHub URL).
// The person's own rules live outside the mod, so a mod update never overwrites them.
export const SETTINGS = () => `${home()}/.config/herdr-app/dev10x/trackers.json`;
const DEFAULTS = [{ match: "\\bGH-(\\d+)\\b", url: "{repo}/issues/$1" }];
const RELOAD_MS = 30000;

let rules = DEFAULTS.map(compile).filter(Boolean);
let loadedAt = 0;
const repos = new Map();

function compile(rule) {
  try {
    return { re: new RegExp(rule.match), url: String(rule.url) };
  } catch (e) {
    console.log(`dev10x trackers: bad rule ${JSON.stringify(rule)}: ${e}`);
    return null;
  }
}

// Reads the settings file now and then; a missing or broken file leaves the defaults.
export async function loadTrackers() {
  if (Date.now() - loadedAt < RELOAD_MS) return;
  loadedAt = Date.now();
  const r = await exec("cat", [SETTINGS()]).catch(() => null);
  if (r?.code !== 0) return;
  try {
    const own = JSON.parse(r.stdout).trackers ?? [];
    rules = [...own, ...DEFAULTS].map(compile).filter(Boolean);
  } catch (e) {
    console.log(`dev10x trackers: ${SETTINGS()}: ${e}`);
  }
}

// The https URL of a folder's `origin`, for {repo}; cached per folder.
export async function repoUrl(cwd) {
  if (!cwd) return null;
  if (repos.has(cwd)) return repos.get(cwd);
  repos.set(cwd, null);
  const r = await exec("git", ["remote", "get-url", "origin"], { cwd }).catch(() => null);
  const raw = r?.code === 0 ? r.stdout.trim() : "";
  const url = raw.replace(/^git@([^:]+):/, "https://$1/").replace(/^ssh:\/\/git@/, "https://").replace(/\.git$/, "") || null;
  repos.set(cwd, url);
  return url;
}

export const knownRepo = (cwd) => repos.get(cwd) ?? null;

// Whether the folder's remote was already asked for (found or not), so callers ask once.
export const repoAsked = (cwd) => repos.has(cwd);

// The first rule's ID found in `text` and its URL, or null. Rules needing {repo} skip
// folders whose remote isn't known yet.
export function ticketLink(text, cwd) {
  if (!text) return null;
  for (const { re, url } of rules) {
    const m = String(text).match(re);
    if (!m) continue;
    if (url.includes("{repo}") && !knownRepo(cwd)) continue;
    const href = url.replace("{repo}", knownRepo(cwd) ?? "").replace(/\$(\d)/g, (_, i) => m[Number(i)] ?? "");
    return { id: m[1] ?? m[0], url: href };
  }
  return null;
}
