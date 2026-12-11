// The history beside the board: Claude sessions that ended or were suspended with Ctrl+Z,
// newest first, each with a way back. The desk daemon follows Claude's session files and
// herdr-core's terminals and keeps them in its database, so this part only draws and
// restores; without the daemon there is no history to show.
import { div } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { hc, run, spaces, theme } from "herdr";
import { deskTabShown, openDeskTab } from "./board.js";
import { Desk, SESSIONS } from "./desk.js";
import { since } from "./look.js";

const TAB_NAME = "History";
const SHELLS = new Set(["fish", "bash", "zsh", "sh", "nu", "pwsh"]);
// A restored row says so until the daemon sees the session run again.
const RESTORING_MS = 20000;

export const openHistory = () => openDeskTab(TAB_NAME, "closed");

export class Closed {
  init(cx) {
    this.shown = deskTabShown(TAB_NAME);
    this.restoring = {};
    this.filter = "";
    this.input = InputState.new({ placeholder: "Filter by name, folder or space…" });
    this.input.on("change", (_e, cx) => {
      this.filter = this.input.value().toLowerCase();
      cx.notify();
    });
    this.desk = new Desk();
    this.desk.start(cx, null, [SESSIONS]);
    cx.timer.every(1000, (cx) => {
      const was = this.shown;
      this.shown = deskTabShown(TAB_NAME);
      if (this.shown !== was) cx.notify();
    });
    cx.timer.every(30000, (cx) => this.shown && cx.notify());
  }

  // The tab a terminal sits in, from the labels the window gives it.
  show(t) {
    if (t?.labels?.["herdr.space"]) run("space.select", { id: t.labels["herdr.space"] });
    if (t?.labels?.["herdr.tab"]) run("tab.select", { id: t.labels["herdr.tab"] });
  }

  // A suspended session comes back with `fg` in the shell that stopped it. An ended one is
  // resumed in its own terminal when that still shows a shell, else in a new tab of its
  // space, or of a new space when that is gone too.
  restore(s, cx) {
    const t = s.terminal ? this.desk.state?.terminals?.[s.terminal] : null;
    const shell = t?.state === "live" && SHELLS.has(t.program);
    this.restoring[s.sessionId] = Date.now();
    cx.notify();
    if (s.state === "suspended") {
      if (shell) hc(["send", s.terminal, "fg"]).catch(() => null);
      this.show(t);
      return;
    }
    if (shell) {
      hc(["send", s.terminal, `claude --resume ${s.sessionId}`]).catch(() => null);
      this.show(t);
      return;
    }
    const argv = ["claude", "--resume", s.sessionId];
    const name = s.name || s.sessionId.slice(0, 8);
    if (spaces().some((sp) => sp.id === s.space)) run("tab.new", { space: s.space, folder: s.cwd, name, argv });
    else run("space.new", { folder: s.cwd, tab: name, argv });
  }

  row(t, s) {
    const busy = Date.now() - (this.restoring[s.sessionId] ?? 0) < RESTORING_MS;
    const suspended = s.state === "suspended";
    return h_flex().id(`dx-closed-${s.sessionId}`).px(12).h(44).gap(12).items_center().rounded(6)
      .hover((el) => el.bg(t.hover))
      .child(div().w(14).flex_none().text_color(suspended ? t.blocked : t.dim).child(suspended ? "⏸" : "■"))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).font_semibold().text_color(t.foreground).child(s.name || s.sessionId))
        .child(div().truncate().text_size(11.5).text_color(t.muted ?? t.dim)
          .child([s.where, s.cwd].filter(Boolean).join("  ·  "))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(since(s.since)))
      .child(div().id(`dx-restore-${s.sessionId}`).flex_none().w(96).h(26).flex().items_center().justify_center()
        .rounded(5).border(1).border_color(busy ? t.border : t.accent).text_size(12)
        .text_color(busy ? t.dim : t.foreground).cursor_pointer().hover((el) => el.bg(t.hover))
        .on_click((_e, cx) => this.restore(s, cx))
        .child(busy ? "restoring…" : suspended ? "▶ Bring back" : "↺ Resume"));
  }

  group(t, title, color, list) {
    if (!list.length) return null;
    return v_flex().gap(2)
      .child(h_flex().px(12).pt(8).pb(4).gap(8).items_center()
        .child(div().text_size(11).font_semibold().text_color(color).child(title))
        .child(div().text_size(11).text_color(t.dim).child(String(list.length))))
      .children(list.map((s) => this.row(t, s)));
  }

  render() {
    const t = theme();
    if (!this.shown) return div().size_full().bg(t.canvas ?? t.background);
    const all = Object.values(this.desk.state?.sessions ?? {})
      .filter((s) => s.state !== "live")
      .filter((s) => !this.filter || [s.name, s.cwd, s.where].filter(Boolean).join(" ").toLowerCase().includes(this.filter))
      .sort((a, b) => b.since - a.since);
    const suspended = all.filter((s) => s.state === "suspended");
    const ended = all.filter((s) => s.state === "ended");
    const body = !this.desk.online
      ? [div().p(12).text_size(13).text_color(t.dim).child("The history lives in the desk daemon, which is not running.")]
      : all.length
        ? [this.group(t, "SUSPENDED (Ctrl+Z)", t.blocked, suspended), this.group(t, "ENDED", t.dim, ended)].filter(Boolean)
        : [div().p(12).text_size(13).text_color(t.dim).child("No closed sessions.")];
    return v_flex().size_full().bg(t.canvas ?? t.background).p(12).gap(10)
      .child(h_flex().flex_none().items_center().gap(10)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Closed sessions"))
        .child(div().flex_1().text_size(12).text_color(t.dim)
          .child("Suspended come back in their shell, ended ones resume where they ran"))
        .child(div().id("dx-history-board").px(8).h(24).flex().items_center().rounded(5).border(1)
          .border_color(t.border).text_size(12).text_color(t.foreground).cursor_pointer()
          .hover((el) => el.bg(t.hover)).on_click(() => openDeskTab("Board", "board")).child("▦ Board")))
      .child(h_flex().flex_none().h(32).px(10).gap(8).items_center().rounded(6).border(1).border_color(t.border)
        .bg(t.background).child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      .child(v_flex().id("dx-closed-list").flex_1().min_h(0).overflow_y_scrollbar().mode("hover").children(body));
  }
}
