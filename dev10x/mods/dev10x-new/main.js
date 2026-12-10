// New session in a project: type an issue link, a ticket number or any task, press Enter.
// A worktree `<repo>-N` is made next to the repo in `.worktrees/` (branch `<repo>-N` from
// the repo's default base, as fish `gwa` does), a space opens in it, and the starred agent
// starts there with `/dev10x-coding:work-on <text>`. The star is kept per repo.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { closeOverlay, exec, knownAgents, panes, props, run, theme } from "herdr";

const BASES = ["origin/develop", "origin/development", "origin/trunk", "origin/main", "origin/master"];
const TICKET = /\b([A-Z][A-Z0-9]+-\d+)\b/;

function slugOf(text) {
  const ticket = TICKET.exec(text)?.[1];
  if (ticket) return ticket.toLowerCase();
  const gh = /\/(pull|issues)\/(\d+)/.exec(text);
  if (gh) return `${gh[1] === "pull" ? "pr" : "issue"}-${gh[2]}`;
  return text.toLowerCase().replace(/https?:\/\/\S+/g, "").replace(/[^a-z0-9]+/g, " ").trim()
    .split(" ").filter((w) => w.length > 2).slice(0, 3).join("-") || "session";
}

async function git(args, cwd, on) {
  const r = await exec("git", args, { cwd, on });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `git ${args[0]} failed`);
  return r.stdout.trim();
}

export default class NewSession extends View {
  init(_props, cx) {
    this.agents = [];
    this.name = "";
    this.star = "claude";
    if (props()?.repo) this.useRepo(props().repo);
    else {
      // Opened by key, not from a project: the focused terminal's repo.
      const pane = panes().find((p) => p.focused);
      cx.spawn(async (cx) => {
        const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], pane?.cwd, pane?.machine)
          .catch(() => null);
        if (common) this.useRepo(JSON.stringify([pane?.machine ?? null, common]));
        else this.error = "This terminal is not in a git repo";
        cx.notify();
      });
    }
    this.input = InputState.new({ placeholder: "Issue link, ticket number or a task…" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    cx.spawn(async (cx) => {
      try { this.agents = (await knownAgents({ on: this.on })).filter((a) => a.installed); } catch { this.agents = []; }
      cx.notify();
    });
  }

  useRepo(repo) {
    const [on, common] = JSON.parse(repo);
    this.on = on || undefined;
    this.main = common.replace(/\/\.git\/?$/, "");
    this.name = this.main.split("/").pop();
    this.starKey = `star:${repo}`;
    this.star = localStorage.getItem(this.starKey) ?? "claude";
  }

  starred() {
    return this.agents.find((a) => a.key === this.star) ?? this.agents[0];
  }

  async nextWorktree() {
    const parent = this.main.split("/").slice(0, -1).join("/");
    const listed = await git(["worktree", "list", "--porcelain"], this.main, this.on);
    const taken = [...listed.matchAll(new RegExp(`/${this.name}-(\\d+)$`, "gm"))].map((m) => Number(m[1]));
    const n = Math.max(0, ...taken) + 1;
    return { path: `${parent}/.worktrees/${this.name}-${n}`, branch: `${this.name}-${n}` };
  }

  go(cx) {
    const text = this.input.value().trim();
    const agent = this.starred();
    if (!text || !agent || !this.main || this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await git(["fetch", "origin"], this.main, this.on).catch(() => null);
        let base = null;
        for (const b of BASES) {
          if (await git(["rev-parse", "--verify", "--quiet", b], this.main, this.on).then(() => true, () => false)) { base = b; break; }
        }
        if (!base) throw new Error("No develop, development, trunk, main or master on origin");
        const wt = await this.nextWorktree();
        await git(["worktree", "add", "-b", wt.branch, wt.path, base], this.main, this.on);
        run("space.new", { name: slugOf(text), folder: wt.path, argv: agent.run, task: `/dev10x-coding:work-on ${text}`, machine: this.on ?? "" });
        closeOverlay(props().overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
        this.busy = false;
        cx.notify();
      }
    });
  }

  agentRow(t, a) {
    const on = a.key === this.starred()?.key;
    return h_flex().id(`dx-agent-${a.key}`).h(30).px(9).gap(10).rounded(6).items_center().cursor_pointer()
      .when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        this.star = a.key;
        if (this.starKey) localStorage.setItem(this.starKey, a.key);
        cx.notify();
      })
      .child(div().w(14).text_color(on ? t.accent : t.dim).child(on ? "★" : "☆"))
      .child(a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14))
      .child(div().flex_1().text_color(t.foreground).child(a.name));
  }

  render() {
    const t = theme();
    return v_flex().size_full().bg(t.popover).p(10).gap(8).text_size(12.8)
      .child(div().text_size(11).font_semibold().text_color(t.dim).child(`NEW SESSION IN ${this.name.toUpperCase()}`))
      .child(Input.new(this.input).h(34).px(10).items_center().rounded(6).border(1).border_color(t.accent)
        .bg(t.background).text_color(t.foreground))
      .child(div().text_size(11).text_color(this.error ? t.danger ?? "#cc241d" : t.dim).child(this.error
        || (this.busy ? "Making the worktree…" : `Enter: new worktree, then /dev10x-coding:work-on with ${this.starred()?.name ?? "…"}`)))
      .child(div().pt(4).text_size(11).text_color(t.dim).child("AGENT (★ = default for this repo)"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().children(this.agents.map((a) => this.agentRow(t, a))));
  }
}
