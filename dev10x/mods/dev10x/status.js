import { div, svg } from "gpui-kit";
import { h_flex, Popover, v_flex } from "gpui-base";
import { exec, hc, keys, nextCommand, panes, run, setShared, shared, spaces, theme } from "herdr";
import { peerName, sessionAt } from "./fleet.js";
import { currentTarget, KEY_COMMANDS, linkRef } from "./look.js";
import { labelsOf, SessionWatch, ticketOf } from "./session.js";
import { CURRENT, loadList, REVEAL } from "./sidebar.js";
import { knownRepo, loadTrackers, repoAsked, repoUrl, ticketLink } from "./trackers.js";
import { checksOf } from "./work.js";

const LINK = "dev10x.link.";

// Claude Code hands context and plan quota only to its statusline command; a statusline that
// leaves `{context_window, rate_limits}` here per session lets the status bar show them.
const USAGE_DIR = "/tmp/claude/status-line";
const USAGE_URL = "https://claude.ai/settings/usage";
const USAGE_MS = 5000;

function eta(reset) {
  const left = Math.round(Number(reset) - Date.now() / 1000);
  if (!Number.isFinite(left)) return "";
  if (left <= 0) return "now";
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  return d ? `${d}d${h}h` : h ? `${h}h${String(m).padStart(2, "0")}m` : `${m}m`;
}

// The Claude statusline's powerline: gruvbox cells, light text, a triangle between cells.
const PL = {
  fg: "#fbf1c7", orange: "#d65d0e", git: "#d79921", purple: "#b16286", purpleDim: "#8f3f71",
  blue: "#458588", blueDim: "#076678", yellowDim: "#b57614", red: "#cc241d", aqua: "#689d6a",
  green: "#98971a", bg3: "#665c54", bg1: "#3c3836",
};
const ARROW = "mods/dev10x/powerline.svg";

const level = (pct) => (pct >= 80 ? PL.red : pct >= 50 ? PL.yellowDim : PL.blueDim);

// Cells side by side, each `{bg, items}`; the triangle takes the left cell's colour on the
// right cell's background, and the last one fades into the bar.
function powerline(t, cells) {
  const out = [];
  cells.forEach((cell, i) => {
    out.push(h_flex().when(!!cell.shrink, (el) => el.flex_shrink(1).min_w(0)).when(!cell.shrink, (el) => el.flex_none()).h_full().pl(i ? 6 : 10).pr(6).gap(8).items_center()
      .bg(cell.bg).text_color(PL.fg).children(cell.items));
    out.push(div().flex_none().h_full().w(10).bg(cells[i + 1]?.bg ?? t.chrome)
      .child(svg(ARROW).w(10).h_full().text_color(cell.bg)));
  });
  return h_flex().flex_shrink(1).min_w(0).h_full().items_center().children(out);
}

// One-click prompts for the shown session: [label, the text sent to its terminal].
const PROMPTS = [
  ["ask", "Use AUQ to ask supervisor to make decisions"],
  ["reflect", "Reflect on this session and note lessons learned"],
];

// What a prompt button last did, by label: "sending", "sent" or the reason it failed.
const sends = {};
const SENT_MS = 2500;

// A press shows what happened: a send can wait for the person's unfinished draft, and a
// second press meanwhile would type the prompt twice.
function send(label, address, text, cx) {
  if (sends[label] === "sending") return;
  sends[label] = "sending";
  cx.notify();
  cx.spawn(async (cx) => {
    const r = await hc(["send", address, text]).catch((e) => ({ code: 1, stderr: `${e}` }));
    sends[label] = r.code === 0 ? "sent" : (r.stderr.trim().split("\n").pop() || "not sent");
    cx.notify();
    cx.timer.after(SENT_MS, (cx) => { delete sends[label]; cx.notify(); });
  });
}

const shownAs = (label) => ({ sending: `${label}…`, sent: `${label} ✓` })[sends[label]] ?? (sends[label] ? `${label} ✗` : label);

// The prompt buttons open the powerline: framed buttons on a dark cell, which then points
// into the next cell. Without a Claude session they are dimmed.
function promptsCell(address) {
  return { bg: PL.bg1, items: PROMPTS.map(([label, text]) => div().id(`dx-prompt-${label}`).flex_none()
    .h(18).px(8).flex().items_center().rounded(3).border(1).border_color(PL.bg3).font_semibold()
    .when(sends[label] === "sent", (el) => el.bg(PL.bg3).border_color(PL.fg))
    .when(!address, (el) => el.opacity(0.4))
    .when(!!address, (el) => el.cursor_pointer().hover((s) => s.bg(PL.bg3).border_color(PL.fg))
      .on_click((_e, cx) => send(label, address, text, cx)))
    .when(!!sends[label] && !["sending", "sent"].includes(sends[label]), (el) => el.tooltip(sends[label]))
    .child(shownAs(label))) };
}

let asks = 0;

// Asks the sidebar to scroll to a row; projectKey unfolds the project so a session row exists.
function reveal(key, projectKey) {
  setShared(REVEAL, { key, projectKey, n: Date.now() * 1000 + (asks++ % 1000) });
}

// The binding as it is, not a hardcoded one; without a binding the hint stays true.
function hint() {
  const binding = keys().find((k) => k.section === "global" && k.action === "app.palette");
  if (!binding) return "commands";
  const name = { ctrl: "Ctrl", shift: "Shift", alt: "Alt", cmd: "Cmd" };
  return `${binding.keys.split("-").map((p) => name[p.toLowerCase()] ?? p.toUpperCase()).join("+")}  commands`;
}

function link(id, text, strong, onClick) {
  return div().id(id).flex_shrink(1).min_w(0).truncate().cursor_pointer()
    .text_color(PL.fg).when(strong, (el) => el.font_semibold())
    .hover((s) => s.underline())
    .on_click((_e, cx) => onClick(cx))
    .child(text);
}

export class Status {
  // The status bar is always shown, so it is the one copy that takes dev10x's key commands.
  init(cx) {
    this.copied = false;
    this.previewOpen = false;
    this.address = null;
    this.watch = new SessionWatch({ withPr: true });
    this.watch.start(cx, currentTarget);
    this.usage = null;
    this.readingUsage = false;
    cx.timer.every(USAGE_MS, (cx) => this.readUsage(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        try {
          KEY_COMMANDS[command]?.();
        } catch (e) {
          console.log(`dev10x key ${command}: ${e}`);
        }
        cx.notify();
      }
    });
  }

  // The shown session and its project. Either scrolls the sidebar to its row; the session also
  // copies its name as other Claude sessions address it.
  where(t) {
    const now = shared(CURRENT);
    if (!now) return null;
    return [
      { bg: PL.orange, items: [link("dx-at-project", now.project, false, () => reveal(`p:${now.projectKey}`, null))] },
      { bg: PL.bg3, shrink: true, items: [link("dx-at-session", this.copied ? "name copied" : now.name, true, (cx) => {
        // Read at click time: the handler can outlive the render that showed an older name.
        const at = shared(CURRENT) ?? now;
        reveal(`s:${at.key}`, at.projectKey);
        cx.write_to_clipboard(at.name);
        this.copied = true;
        cx.timer.after(1500, (cx) => { this.copied = false; cx.notify(); });
        cx.notify();
      })] },
    ];
  }

  // Previews in the person's order, starred ones kept in localStorage by Vercel project name.
  ranked(previews) {
    const order = loadList("previewOrder");
    const rank = (p) => { const i = order.indexOf(p.name); return i < 0 ? order.length : i; };
    return previews.map((p, i) => ({ ...p, i })).sort((a, b) => rank(a) - rank(b) || a.i - b.i);
  }

  // Up to two previews are links; more show the starred (else the first) and a ▾ menu with
  // the rest, where each can be starred and moved up or down.
  previewLinks(t, previews) {
    if (previews.length <= 2) {
      return previews.map((p, i) => linkRef(t, `dx-st-preview-${i}`, previews.length === 1 ? "Preview" : `▸ ${p.name}`, p.url, PL.fg));
    }
    const stars = loadList("previewStars");
    const list = this.ranked(previews);
    const main = list.find((p) => stars.includes(p.name)) ?? list[0];
    const save = (names) => {
      const old = loadList("previewOrder").filter((n) => !names.includes(n));
      localStorage.setItem("previewOrder", JSON.stringify([...names, ...old]));
    };
    const move = (cx, i, by) => {
      const names = list.map((p) => p.name);
      const j = i + by;
      if (j < 0 || j >= names.length) return;
      [names[i], names[j]] = [names[j], names[i]];
      save(names);
      cx.notify();
    };
    const star = (cx, name) => {
      const next = stars.includes(name) ? stars.filter((n) => n !== name) : [...stars, name];
      localStorage.setItem("previewStars", JSON.stringify(next));
      cx.notify();
    };
    const button = (id, text, color, onClick) => div().id(id).flex_none().w(18).text_center().rounded(3)
      .text_color(color).hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(text);
    const item = (p, i) => h_flex().id(`dx-pv-${i}`).h(26).px(6).gap(4).items_center().rounded(3)
      .hover((s) => s.bg(t.hover))
      .child(button(`dx-pv-star-${i}`, stars.includes(p.name) ? "★" : "☆", stars.includes(p.name) ? t.blocked : t.dim,
        (cx) => star(cx, p.name)))
      .child(div().id(`dx-pv-open-${i}`).flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground)
        .hover((s) => s.underline())
        .on_click((_e, cx) => { this.previewOpen = false; cx.open_url(p.url); cx.notify(); })
        .child(p.name))
      .child(button(`dx-pv-up-${i}`, "↑", i ? t.muted : t.border, (cx) => move(cx, i, -1)))
      .child(button(`dx-pv-down-${i}`, "↓", i < list.length - 1 ? t.muted : t.border, (cx) => move(cx, i, 1)));
    const menu = Popover.new("dx-previews").anchor("bottom_left").open(this.previewOpen)
      .on_open_change((open, cx) => { this.previewOpen = open; cx.notify(); })
      .trigger(div().id("dx-pv-more").flex_none().px(4).rounded(3).text_size(11).text_color(PL.fg)
        .hover((s) => s.bg(PL.purpleDim)).child(`+${list.length - 1} ▾`))
      .content(v_flex().w(300).p(4).mb(6).rounded(6).border(1).border_color(t.border).bg(t.surface ?? t.chrome)
        .child(div().px(6).pt(2).pb(4).text_size(10.5).font_semibold().text_color(t.dim).child("PREVIEWS"))
        .children(list.map(item)));
    return [linkRef(t, "dx-st-preview-main", `▸ ${main.name}`, main.url, PL.fg), menu];
  }

  // The shown session's PR with its checks, Vercel preview and context, and the links the
  // session put on its terminal (`hc label $HC_TERMINAL_ID dev10x.link.<name>=<url>`).
  refs(t, cwd, branch, data) {
    const pr = this.watch.pr;
    const ticket = ticketOf(branch) ?? ticketOf(peerName(sessionAt(this.address)));
    const c = pr ? checksOf(pr.statusCheckRollup) : null;
    const checks = c && c.passed + c.failed + c.running;
    const previews = pr?.previews ?? [];
    const links = Object.entries(labelsOf(this.address)).filter(([k, v]) => k.startsWith(LINK) && /^https?:\/\//.test(v));
    const repo = knownRepo(cwd);
    const tracked = [
      ticket ? linkRef(t, "dx-st-ticket", ticket, ticketLink(ticket, cwd)?.url ?? null, PL.fg) : null,
      pr ? linkRef(t, "dx-st-pr", `PR #${pr.number}`, pr.url, PL.fg) : null,
    ].filter(Boolean);
    const shown = this.previewLinks(t, previews);
    return [
      branch ? { bg: PL.git, shrink: true, items: [
        svg("mods/workspace-chrome/branch.svg").size(13).flex_none().text_color(PL.fg),
        linkRef(t, "dx-st-branch", branch, repo ? `${repo}/tree/${branch}` : null, PL.fg).flex_shrink(1).min_w(0).truncate(),
      ] } : null,
      tracked.length ? { bg: PL.aqua, items: tracked } : null,
      checks ? { bg: c.failed ? PL.red : c.running ? PL.yellowDim : PL.green, items: [
        linkRef(t, "dx-st-ci", c.failed ? `CI ${c.failed} failing` : c.running ? `CI ${c.running} running` : "CI passed",
          pr.url + "/checks", PL.fg),
      ] } : null,
      shown.length ? { bg: PL.purple, items: shown } : null,
      links.length ? { bg: PL.purpleDim, items: links.map(([k, v]) => linkRef(t, `dx-st-${k}`, k.slice(LINK.length), v, PL.fg)) } : null,
      ...this.usageCells(t, data),
    ].filter(Boolean);
  }

  // Context as a percent once the statusline left one, else tokens from the transcript;
  // then the 5-hour and 7-day plan quota with the time until each resets.
  usageCells(t, data) {
    const u = data?.sessionId && this.usage?.id === data.sessionId ? this.usage.value : null;
    const ctx = u?.context_window?.used_percentage;
    const text = (value) => div().flex_none().text_size(11).child(value);
    const quota = (key, label) => {
      const q = u?.rate_limits?.[key];
      if (q?.used_percentage == null) return null;
      const pct = Math.round(q.used_percentage);
      const left = eta(q.resets_at);
      return { bg: level(pct), items: [linkRef(t, `dx-st-${key}`, `${label} ${pct}%${left ? ` ↻${left}` : ""}`, USAGE_URL, PL.fg)] };
    };
    return [
      ctx != null ? { bg: PL.blue, items: [text(`ctx ${Math.round(ctx)}%`)] }
        : data?.context ? { bg: PL.blue, items: [text(`ctx ${Math.round(data.context / 1000)}k`)] } : null,
      quota("five_hour", "5h"),
      quota("seven_day", "7d"),
    ];
  }

  readUsage(cx) {
    const id = this.watch.data?.sessionId;
    if (!id || this.readingUsage) return;
    this.readingUsage = true;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("cat", [`${USAGE_DIR}/session-${id}.json`]).catch(() => null);
        let value = null;
        try { value = r?.code === 0 ? JSON.parse(r.stdout) : null; } catch { value = null; }
        this.usage = { id, value };
        cx.notify();
      } finally {
        this.readingUsage = false;
      }
    });
  }

  render(cx) {
    try {
      return this.draw(cx);
    } catch (e) {
      return div().px(12).text_size(11).text_color(theme().ansi1).child(`status: ${e?.stack ?? e}`.slice(0, 400));
    }
  }

  draw(cx) {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const where = this.where(t);
    const target = currentTarget();
    this.watch.follow(cx);
    this.address = target?.address ?? null;
    const data = this.watch.of(target);
    const pane = target && panes().find((p) => p.pane === target.pane);
    const cwd = pane?.cwd ?? null;
    // A transcript outside git records its branch as "HEAD".
    const branch = [data?.branch, pane?.branch, space?.branch].find((b) => b && b !== "HEAD") ?? null;
    if (cwd && !repoAsked(cwd)) cx.spawn(async (cx) => { await loadTrackers(); if (await repoUrl(cwd)) cx.notify(); });
    const cells = [
      promptsCell(sessionAt(this.address) ? this.address : null),
      ...(where ?? []),
      space?.machine ? { bg: PL.bg1, items: [div().flex_none().child(space.machine)] } : null,
      ...this.refs(t, cwd, branch, data),
    ].filter(Boolean);
    return h_flex().size_full().pr(12).gap(12).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .text_size(11.5).text_color(t.muted)
      .child(powerline(t, cells))
      .child(div().flex_1())
      .child(div().id("dx-palette").flex_none().text_color(t.dim).hover((s) => s.text_color(t.foreground))
        .on_click(() => run("app.palette")).child(hint()));
  }
}
