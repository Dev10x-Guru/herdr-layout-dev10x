import { exec, home, panes, terminalRows } from "herdr";

// Ctrl-click on a file path in a terminal opens it in the editor. Claude Code prints an edit as
// `Update(path)` with a numbered diff below it, so a path without `:line` opens at the first
// line that edit changed.
const SETTINGS = () => `${home()}/.config/herdr-app/dev10x/editor.json`;
const DEFAULT = {
  open: ["pycharm-professional", "{path}"],
  open_at_line: ["pycharm-professional", "--line", "{line}", "{path}"],
};
// How far back from the bottom of the view to look for the clicked `Update(path)`.
const LOOK_BACK = 400;
const EDIT = /\b(?:Update|Edit|Write|MultiEdit)\(/;
const DIFF_ROW = /^\s*(\d+)\s?([+-])?\s/;
const NEXT_ENTRY = /^\s*[●⏺]/;

async function editor() {
  const r = await exec("cat", [SETTINGS()]).catch(() => null);
  if (r?.code !== 0) return DEFAULT;
  try {
    return { ...DEFAULT, ...JSON.parse(r.stdout) };
  } catch {
    return DEFAULT;
  }
}

const textOf = (row) => row.cells.map((c) => c.text || " ").join("");

// The bottom-most `Update(raw)` at or above the bottom of what the pane shows, then the first
// added line in its diff (a removal-only edit: the first removed line).
function changedLine(terminal, raw) {
  const pane = panes().find((p) => p.terminal === terminal);
  const probe = terminalRows(terminal, 0, 0);
  if (!probe) return null;
  const bottom = probe.total - (pane?.scroll?.from_bottom ?? 0);
  const from = Math.max(0, bottom - LOOK_BACK);
  const rows = terminalRows(terminal, from, bottom - from)?.rows.map(textOf) ?? [];
  const name = raw.split("/").pop();
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!EDIT.test(rows[i]) || !rows[i].includes(name)) continue;
    let added = null;
    let removed = null;
    for (const row of rows.slice(i + 1)) {
      if (NEXT_ENTRY.test(row)) break;
      const m = row.replace(/^\s*⎿/, " ").match(DIFF_ROW);
      if (!m) continue;
      if (m[2] === "+") added ??= Number(m[1]);
      if (m[2] === "-") removed ??= Number(m[1]);
      if (added) break;
    }
    return added ?? removed;
  }
  return null;
}

/** @type {import("herdr").HandleLink} */
export async function handleLink({ link, source }) {
  if (link.kind !== "file" || !link.path || source.machine) return "pass";
  const line = link.line ?? changedLine(source.terminal, link.raw);
  const e = await editor();
  const argv = (line ? e.open_at_line : e.open)
    .map((part) => part.replace("{path}", link.path).replace("{line}", String(line)));
  // Detached: an editor that was not running would otherwise hold the click until it quits.
  await exec("sh", ["-c", '"$@" >/dev/null 2>&1 &', "open", ...argv]);
  return "handled";
}
