// The board: every session as a card in a column by what it needs next, like a kanban.
// The sidebar already knows each session's status and PR, so it publishes the cards in
// shared `dev10x.board`; the board sorts and draws them, and adds what each Claude session
// is doing from its transcript, as Overwatch's overview does. The desk daemon reads the
// transcripts and keeps the recaps in its database, so an opened board shows them at once;
// without the daemon the board reads them itself.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { panes, run, shared, spaces, theme } from "herdr";
import { Desk, RECAPS } from "./desk.js";
import { mark, since } from "./look.js";
import { load, sessionOf } from "./session.js";

export const BOARD = "dev10x.board";
const TAB_NAME = "Board";
// Which transcript each card reads, remembered so the next board finds its recaps at once.
const PATHS = "board.paths";
// Resolving a card's transcript, and without the daemon reading it, every RECAP_MS. A
// transcript is read again only when it grew (load() keys on its size), so this is cheap.
const RECAP_MS = 15000;
const SAID_CHARS = 220;
const MAX_STEPS = 12;

const lastParagraph = (text) => {
  const said = text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean).at(-1) ?? "";
  return said.length > SAID_CHARS ? `${said.slice(0, SAID_CHARS).trimEnd()}…` : said;
};

// Tasks done of all, the one in progress, the agent's last paragraph and its open question:
// the same recap the daemon makes, read here when it is not running.
async function recapFrom(file) {
  const data = await load(file).catch(() => null);
  if (!data) return null;
  const said = data.messages.filter((m) => m.role === "assistant").at(-1)?.text ?? "";
  return {
    done: data.tasks.filter((t) => t.status === "completed").length,
    total: data.tasks.length,
    current: data.tasks.find((t) => t.status === "in_progress")?.subject ?? "",
    said: lastParagraph(said),
    question: data.question?.[0]?.question ?? null,
  };
}

const LANES = [
  { key: "needs", title: "NEEDS YOU", color: "blocked" },
  { key: "working", title: "WORKING", color: "working" },
  { key: "review", title: "IN REVIEW", color: "accent" },
  { key: "ready", title: "READY TO MERGE", color: "done" },
  { key: "idle", title: "IDLE", color: "idle" },
];

const BLOCKING_REVIEW = new Set(["CHANGES_REQUESTED", "REVIEW_REQUIRED"]);

// Needs you comes first whatever the PR says; then what the agent does; then the PR.
export function laneOf(card) {
  if (card.status === "blocked") return "needs";
  if (card.status === "working") return "working";
  const pr = card.pr;
  if (pr?.state !== "OPEN") return "idle";
  const green = !pr.checks.failed && !pr.checks.running;
  return green && pr.mergeable !== "CONFLICTING" && !BLOCKING_REVIEW.has(pr.review) ? "ready" : "review";
}

// What stands between a PR and its merge, worst first.
function problems(pr) {
  if (!pr || pr.state !== "OPEN") return [];
  const out = [];
  if (pr.checks.failed) out.push({ text: `CI ✗ ${pr.checks.failed}`, color: "danger" });
  if (pr.mergeable === "CONFLICTING") out.push({ text: "conflict", color: "danger" });
  if (pr.review === "CHANGES_REQUESTED") out.push({ text: "changes requested", color: "blocked" });
  if (pr.review === "REVIEW_REQUIRED") out.push({ text: "awaiting review", color: "dim" });
  if (pr.checks.running) out.push({ text: `CI … ${pr.checks.running}`, color: "dim" });
  return out;
}

// A desk tab (the board, the history) is found by its name and holds no terminal. Its mod
// pane carries no title in panes(), so the tab is found by name in spaces().
const isDeskTab = (name, tab, ps) => tab.name === name && !ps.some((p) => p.tab === tab.id && p.terminal);

const deskTabs = (name) => {
  const ps = panes();
  return spaces().flatMap((space) => space.tabs.filter((tab) => isDeskTab(name, tab, ps)).map((tab) => ({ space, tab })));
};

// One tab of each is enough: show the open one, in whichever space it is, else open it in
// the shown space.
export function openDeskTab(name, role) {
  const open = deskTabs(name)[0];
  if (open) {
    run("space.select", { id: open.space.id });
    run("tab.select", { id: open.tab.id });
    return;
  }
  run("tab.new", { name, mod: "dev10x", props: { role } });
}

export const openBoard = () => openDeskTab(TAB_NAME, "board");

// A desk tab nobody looks at does nothing: Herdr keeps a hidden tab's copy running.
export const deskTabShown = (name) => {
  const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
  return !!tab && isDeskTab(name, tab, panes());
};
const boardShown = () => deskTabShown(TAB_NAME);

// "how long since" on the cards only moves by the minute.
const SINCE_MS = 30000;
// A card keeps its transcript while its session runs; all are looked up again this often.
const RESOLVE_ALL_MS = 60000;

export class Board {
  init(cx) {
    this.recaps = {};
    this.paths = JSON.parse(localStorage.getItem(PATHS) ?? "{}");
    this.shown = boardShown();
    this.resolvedAt = 0;
    this.desk = new Desk();
    this.desk.start(cx, () => this.shown && this.watch(), [RECAPS]);
    cx.timer.every(1000, (cx) => {
      const was = this.shown;
      this.shown = boardShown();
      if (this.shown && !was) {
        this.readRecaps(cx);
        cx.notify();
      }
    });
    if (this.shown) cx.timer.after(300, (cx) => this.readRecaps(cx));
    cx.timer.every(SINCE_MS, (cx) => this.shown && cx.notify());
    cx.timer.every(RECAP_MS, (cx) => this.shown && this.readRecaps(cx));
  }

  // Tells the daemon which transcripts to follow; it drops any not sent for a few minutes.
  watch() {
    const transcripts = Object.values(this.paths).filter((p) => p.path);
    if (transcripts.length) this.desk.send("Watch", { transcripts });
  }

  readRecaps(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const paths = {};
        const recaps = {};
        const all = !this.desk.online || Date.now() - this.resolvedAt > RESOLVE_ALL_MS;
        if (all) this.resolvedAt = Date.now();
        for (const c of (shared(BOARD) ?? []).filter((c) => c.claude && c.address)) {
          if (!all && this.paths[c.key]?.path) {
            paths[c.key] = this.paths[c.key];
            continue;
          }
          const file = await sessionOf({ address: c.address }).catch(() => null);
          if (!file) continue;
          paths[c.key] = { path: file.path, cwd: c.cwd ?? "" };
          if (!this.desk.online) recaps[c.key] = await recapFrom(file);
        }
        this.paths = paths;
        localStorage.setItem(PATHS, JSON.stringify(paths));
        if (this.desk.online) this.watch();
        else this.recaps = recaps;
      } finally {
        this.reading = false;
      }
      cx.notify();
    });
  }

  refresh(cx) {
    if (this.desk.online) this.desk.send("Refresh");
    else this.readRecaps(cx);
  }

  recap(t, c) {
    const r = this.desk.recap(this.paths[c.key]?.path) ?? this.recaps[c.key];
    if (!r) return null;
    const steps = Math.min(r.total, MAX_STEPS);
    const lit = r.total ? Math.round((r.done / r.total) * steps) : 0;
    return v_flex().gap(5)
      .when(!!r.question && c.status === "blocked", (el) => el.child(div().text_size(12).text_color(t.blocked)
        .child(`? ${r.question}`)))
      .when(r.total > 0, (el) => el.child(v_flex().gap(3)
        .child(h_flex().gap(6).text_size(11).text_color(t.dim)
          .child(div().flex_none().text_color(t.foreground).child(`${r.done}/${r.total}`))
          .child(div().flex_1().min_w(0).truncate().child(r.current)))
        .child(h_flex().gap(2).children(Array.from({ length: steps }, (_, i) =>
          div().flex_1().h(4).rounded(2).bg(i < lit ? t.working : t.border))))))
      .when(!!r.said, (el) => el.child(div().text_size(11.5).text_color(t.muted ?? t.dim).child(r.said)));
  }

  card(t, c) {
    const merged = c.pr && c.pr.state !== "OPEN" ? c.pr.state.toLowerCase() : null;
    return v_flex().id(`dx-card-${c.key}`).p(10).gap(6).rounded(6).border(1).border_color(t.border)
      .bg(t.background).cursor_pointer().hover((s) => s.border_color(t.accent))
      .on_click(() => {
        run("space.select", { id: c.space });
        run("tab.select", { id: c.tab });
      })
      .child(h_flex().gap(6).items_center()
        .child(mark(t, c.status))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(c.label))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(since(c.since))))
      .child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted ?? t.dim)
        .child(div().flex_1().min_w(0).truncate().child(c.project))
        .when(!!c.ticket, (el) => el.child(div().flex_none().text_color(t.foreground).child(c.ticket)))
        .when(!!c.pr, (el) => el.child(div().flex_none().text_color(t.accent).child(`#${c.pr.number}`))))
      .when(!!merged, (el) => el.child(div().text_size(11).text_color(t.dim).child(`PR ${merged}`)))
      .children([this.recap(t, c)].filter(Boolean))
      .child(h_flex().flex_wrap().gap(4).children(problems(c.pr).map((p) => {
        const color = t[p.color] ?? t.dim;
        return div().px(6).h(18).flex().items_center().rounded(5).bg(color + "26")
          .text_size(10.5).font_semibold().text_color(color).child(p.text);
      })));
  }

  lane(t, lane, cards) {
    const color = t[lane.color] ?? t.accent;
    return v_flex().flex_1().min_w(0).h_full().rounded(8).bg(t.chrome)
      .child(h_flex().flex_none().px(12).py(10).gap(8).items_center().border_b(2).border_color(color)
        .child(div().text_size(12).font_semibold().text_color(t.foreground).child(lane.title))
        .child(div().px(6).rounded(8).bg(color + "33").text_size(11).text_color(t.foreground).child(String(cards.length))))
      .child(v_flex().id(`dx-lane-${lane.key}`).flex_1().min_h(0).p(8).gap(8).overflow_y_scrollbar().mode("hover")
        .children(cards.length ? cards.map((c) => this.card(t, c))
          : [div().px(4).text_size(12).text_color(t.dim).child("Nothing here")]));
  }

  render() {
    const t = theme();
    // Every setShared re-renders every mod, hidden copies too.
    if (!this.shown) return div().size_full().bg(t.canvas ?? t.background);
    const cards = shared(BOARD) ?? [];
    const byLane = Object.fromEntries(LANES.map((l) => [l.key, []]));
    for (const c of cards) byLane[laneOf(c)].push(c);
    for (const list of Object.values(byLane)) list.sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
    const live = this.desk.online;
    return v_flex().size_full().bg(t.canvas ?? t.background).p(12).gap(10)
      .child(h_flex().flex_none().items_center().gap(10)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Dev10x board"))
        .child(div().flex_1().text_size(12).text_color(t.dim).child(`${cards.length} sessions · click a card to open it`))
        .child(div().text_size(12).text_color(live ? t.done : t.dim)
          .child(live ? "● live from the desk daemon" : "○ no desk daemon, reading directly"))
        .child(div().id("dx-board-refresh").px(8).h(24).flex().items_center().rounded(5).border(1)
          .border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.refresh(cx)).child("↻ Refresh"))
        .child(div().id("dx-board-history").px(8).h(24).flex().items_center().rounded(5).border(1)
          .border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click(() => openDeskTab("History", "closed")).child("↺ History")))
      .child(h_flex().flex_1().min_h(0).gap(10).children(LANES.map((l) => this.lane(t, l, byLane[l.key]))));
  }
}
