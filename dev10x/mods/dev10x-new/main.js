// New session in a project: type an issue link, a ticket number or any task, press Enter.
// A worktree `<repo>-N` is made next to the repo in `.worktrees/` (branch `<repo>-N` from
// the repo's default base, as fish `gwa` does), a space opens in it, and the starred agent
// starts there with `/<skill> <text>`. Per repo it remembers the agent, the starred skills
// and the skills used last; any installed skill can be found and starred. For Gemini CLI the
// list holds its own slash commands instead of Claude skills.
import { View, div, image, svg } from "gpui-kit";
import { h_flex, Input, InputState, v_flex } from "gpui-base";
import { closeOverlay, exec, knownAgents, panes, props, run, theme } from "herdr";

const BASES = ["origin/develop", "origin/development", "origin/trunk", "origin/main", "origin/master"];
const TICKET = /\b([A-Z][A-Z0-9]+-\d+)\b/;
const DEFAULT_SKILL = "dev10x-coding:work-on";
const RECENT = 5;
const FOUND = 8;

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

const versionOrder = (a, b) => a.localeCompare(b, undefined, { numeric: true });

const homeOf = async (on) => (await exec("sh", ["-c", 'printf %s "$HOME"'], { on }))?.stdout?.trim();

// Installed skills by the name a prompt invokes them with: `plugin:skill` for the newest
// cached version of each plugin, the frontmatter name for personal and project skills.
async function installedSkills(on, repo) {
  const home = await homeOf(on);
  if (!home) return [];
  const dirs = [`${home}/.claude/skills`, `${home}/.claude/plugins/cache`, `${repo}/.claude/skills`];
  const r = await exec("grep", ["-r", "-m1", "-H", "--include=SKILL.md", "^name:", ...dirs], { on });
  const newest = new Map();
  const found = [];
  for (const line of (r?.stdout ?? "").split("\n")) {
    const m = /^(.*)\/SKILL\.md:name:\s*["']?([^"'\s]+)/.exec(line);
    if (!m) continue;
    const plugin = /\/plugins\/cache\/[^/]+\/([^/]+)\/([^/]+)\/skills\//.exec(m[1]);
    if (plugin) {
      const [, name, version] = plugin;
      if (!newest.has(name) || versionOrder(newest.get(name), version) < 0) newest.set(name, version);
      found.push({ plugin: name, version, skill: m[2] });
    } else {
      found.push({ skill: m[2] });
    }
  }
  const names = found
    .filter((s) => !s.plugin || newest.get(s.plugin) === s.version)
    .map((s) => (s.plugin && !s.skill.includes(":") ? `${s.plugin}:${s.skill}` : s.skill));
  return [...new Set(names)].sort();
}

// Gemini CLI has no Claude skills; its slash commands are TOML files under a commands folder
// (personal, the repo's, each extension's), a subfolder adding `folder:` to the name.
const GEMINI_COMMANDS = 'for d in "$1" "$HOME"/.gemini/commands "$HOME"/.gemini/extensions/*/commands; do '
  + '[ -d "$d" ] && (cd "$d" && find . -name "*.toml"); done; true';

async function geminiCommands(on, repo) {
  const r = await exec("sh", ["-c", GEMINI_COMMANDS, "commands", `${repo}/.gemini/commands`], { on });
  const names = (r?.stdout ?? "").split("\n").filter(Boolean)
    .map((path) => path.replace(/^\.\//, "").replace(/\.toml$/, "").replaceAll("/", ":"));
  return [...new Set(names)].sort();
}

const skillsFor = (agent, on, repo) => (agent === "gemini" ? geminiCommands(on, repo) : installedSkills(on, repo));

export default class NewSession extends View {
  init(_props, cx) {
    this.agents = [];
    this.skills = [];
    this.name = "";
    this.star = "claude";
    this.memory = { stars: [DEFAULT_SKILL], recent: [] };
    this.skill = DEFAULT_SKILL;
    this.query = "";
    if (props()?.repo) this.useRepo(props().repo, cx);
    else {
      // Opened by key, not from a project: the focused terminal's repo.
      const pane = panes().find((p) => p.focused);
      cx.spawn(async (cx) => {
        const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], pane?.cwd, pane?.machine)
          .catch(() => null);
        if (common) this.useRepo(JSON.stringify([pane?.machine ?? null, common]), cx);
        else this.error = "This terminal is not in a git repo";
        cx.notify();
      });
    }
    this.input = InputState.new({ placeholder: "Issue link, ticket number or a task…" });
    this.input.on("change", (_e, cx) => { this.error = ""; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.go(cx));
    this.search = InputState.new({ placeholder: "Find a skill…" });
    this.search.on("change", (_e, cx) => { this.query = this.search.value().trim().toLowerCase(); cx.notify(); });
    this.search.on("submit", (_e, cx) => {
      const first = this.found()[0];
      if (first) this.pick(first, cx);
    });
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    cx.spawn(async (cx) => {
      try { this.agents = (await knownAgents({ on: this.on })).filter((a) => a.installed); } catch { this.agents = []; }
      // The remembered agent may be gone from this machine: the list follows the one that starts.
      const key = this.starred()?.key;
      if (key && key !== this.star && this.repo) {
        this.star = key;
        this.useAgent(key, cx);
      }
      cx.notify();
    });
  }

  useRepo(repo, cx) {
    const [on, common] = JSON.parse(repo);
    this.on = on || undefined;
    this.main = common.replace(/\/\.git\/?$/, "");
    this.name = this.main.split("/").pop();
    this.repo = repo;
    this.starKey = `star:${repo}`;
    this.star = localStorage.getItem(this.starKey) ?? "claude";
    this.useAgent(this.star, cx);
  }

  // Each agent has its own commands, so its own starred and recent ones. Claude's keep the
  // key they had before other agents had a list.
  useAgent(agent, cx) {
    const own = agent === "gemini";
    const fallback = own ? "" : DEFAULT_SKILL;
    this.skillKey = own ? `skills:${agent}:${this.repo}` : `skills:${this.repo}`;
    this.memory = { stars: own ? [] : [DEFAULT_SKILL], recent: [] };
    try { this.memory = { ...this.memory, ...JSON.parse(localStorage.getItem(this.skillKey) ?? "{}") }; } catch {}
    this.skill = this.memory.recent[0] ?? this.memory.stars[0] ?? fallback;
    this.skills = [];
    cx.spawn(async (cx) => {
      this.skills = await skillsFor(agent, this.on, this.main).catch(() => []);
      cx.notify();
    });
  }

  remember() {
    if (this.skillKey) localStorage.setItem(this.skillKey, JSON.stringify(this.memory));
  }

  starred() {
    return this.agents.find((a) => a.key === this.star) ?? this.agents[0];
  }

  // Starred first, then the ones used last; "" is plain text with no skill.
  shortlist() {
    return [...new Set([...this.memory.stars, ...this.memory.recent, this.skill, ""])];
  }

  found() {
    if (!this.query) return [];
    return this.skills.filter((s) => s.toLowerCase().includes(this.query)).slice(0, FOUND);
  }

  pick(skill, cx) {
    this.skill = skill;
    this.search.set_value("");
    this.query = "";
    this.input.focus();
    cx.notify();
  }

  toggleStar(skill, cx) {
    const stars = this.memory.stars;
    this.memory.stars = stars.includes(skill) ? stars.filter((s) => s !== skill) : [...stars, skill];
    this.remember();
    cx.notify();
  }

  async nextWorktree() {
    const parent = this.main.split("/").slice(0, -1).join("/");
    // A number is taken by a worktree folder or by a branch left behind after its worktree went.
    const listed = await git(["worktree", "list", "--porcelain"], this.main, this.on);
    const branches = await git(["for-each-ref", "--format=%(refname:short)", `refs/heads/${this.name}-*`], this.main, this.on);
    const taken = [
      ...listed.matchAll(new RegExp(`/${this.name}-(\\d+)$`, "gm")),
      ...branches.matchAll(new RegExp(`^${this.name}-(\\d+)$`, "gm")),
    ].map((m) => Number(m[1]));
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
        const task = this.skill ? `/${this.skill} ${text}` : text;
        run("space.new", { name: slugOf(text), folder: wt.path, argv: agent.run, task, machine: this.on ?? "" });
        if (this.skill) {
          this.memory.recent = [this.skill, ...this.memory.recent.filter((s) => s !== this.skill)].slice(0, RECENT);
          this.remember();
        }
        closeOverlay(props().overlay);
      } catch (e) {
        this.error = String(e.message ?? e);
        this.busy = false;
        cx.notify();
      }
    });
  }

  skillChip(t, skill) {
    const on = skill === this.skill;
    const starred = this.memory.stars.includes(skill);
    return h_flex().id(`dx-skill-${skill || "none"}`).h(26).pl(4).pr(9).gap(4).rounded(13).items_center().border(1)
      .border_color(on ? t.accent : t.border).when(on, (el) => el.bg(t.selected)).hover((s) => s.border_color(t.accent))
      .cursor_pointer().on_click((_e, cx) => this.pick(skill, cx))
      .when(!!skill, (el) => el.child(div().id(`dx-skill-star-${skill}`).px(4).text_color(starred ? t.accent : t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleStar(skill, cx); })
        .child(starred ? "★" : "☆")))
      .child(div().pl(skill ? 0 : 5).text_color(skill ? t.foreground : t.dim).child(skill || "no skill"));
  }

  foundRow(t, skill) {
    const starred = this.memory.stars.includes(skill);
    return h_flex().id(`dx-found-${skill}`).h(28).px(9).gap(10).rounded(6).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(skill, cx))
      .child(div().id(`dx-found-star-${skill}`).w(14).text_color(starred ? t.accent : t.dim)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggleStar(skill, cx); })
        .child(starred ? "★" : "☆"))
      .child(div().flex_1().truncate().text_color(t.foreground).child(skill));
  }

  agentChip(t, a) {
    const on = a.key === this.starred()?.key;
    return h_flex().id(`dx-agent-${a.key}`).h(26).px(9).gap(6).rounded(13).items_center().border(1)
      .border_color(on ? t.accent : t.border).when(on, (el) => el.bg(t.selected)).hover((s) => s.border_color(t.accent))
      .cursor_pointer()
      .on_click((_e, cx) => {
        if (a.key === this.star) return;
        this.star = a.key;
        if (this.starKey) {
          localStorage.setItem(this.starKey, a.key);
          this.useAgent(a.key, cx);
        }
        cx.notify();
      })
      .child(a.tint ? svg(a.icon).size(13).text_color(t.foreground) : image(a.icon).size(13))
      .child(div().text_color(t.foreground).child(a.name));
  }

  render() {
    const t = theme();
    const head = (text) => div().pt(4).text_size(11).font_semibold().text_color(t.dim).child(text);
    const field = (state) => Input.new(state).h(32).px(10).items_center().rounded(6).border(1)
      .bg(t.background).text_color(t.foreground);
    const command = this.skill ? `/${this.skill} <text>` : "the text alone";
    return v_flex().size_full().bg(t.popover).p(10).gap(7).text_size(12.8)
      .child(head(`NEW SESSION IN ${this.name.toUpperCase()}`))
      .child(field(this.input).border_color(t.accent))
      .child(div().text_size(11).text_color(this.error ? t.danger ?? "#cc241d" : t.dim).child(this.error
        || (this.busy ? "Making the worktree…" : `Enter: new worktree, then ${command} with ${this.starred()?.name ?? "…"}`)))
      .child(head("SKILL (★ kept for this repo, then the last used)"))
      .child(h_flex().flex_wrap().gap(6).children(this.shortlist().map((s) => this.skillChip(t, s))))
      .child(field(this.search).border_color(t.input))
      .child(v_flex().children(this.found().map((s) => this.foundRow(t, s)))
        .when(!!this.query && this.found().length === 0, (el) => el.child(div().px(9).text_color(t.dim)
          .child(this.skills.length ? "No skill matches" : "Looking for installed skills…"))))
      .child(head("AGENT"))
      .child(h_flex().flex_wrap().gap(6).children(this.agents.map((a) => this.agentChip(t, a))));
  }
}
