import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { exec, openOverlay, panes, run, setAgentOrder, spaces, theme } from "herdr";
import { refreshFleet, sessionAt, STATUS } from "./fleet.js";
import { mark, paneName, programIcon, strongest } from "./look.js";

const ROW = 28;
const INDENT = 16;
const FLEET_MS = 5000;

// Herdr's status wins; Claude Code started in a shell has none, so its fleet session's stands in.
const paneMark = (p) => p.status ?? STATUS[sessionAt(p.terminal)?.status] ?? null;
// A tab or space with any Herdr agent has a status of its own; a waiting shell session must still win over it.
const tabMark = (tab, ps) => strongest([tab.status, ...ps.filter((p) => p.tab === tab.id && p.terminal).map(paneMark)]);
const spaceMark = (space, ps) => strongest([space.status, ...space.tabs.map((tab) => tabMark(tab, ps))]);

function place(space, ps) {
  const tabs = new Set(space.tabs.map((t) => t.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder;
}

const whereKey = (space, ps) => JSON.stringify([space.machine ?? null, place(space, ps)]);

// The repo a folder belongs to, and whether the folder is a linked worktree of it.
async function repoOf(key) {
  const [on, cwd] = JSON.parse(key);
  const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd, on });
  if (r.code !== 0) return null;
  const [common, top] = r.stdout.trim().split("\n");
  return { repo: JSON.stringify([on, common]), linked: common !== `${top}/.git` };
}

const repoName = (repo) => JSON.parse(repo)[1].replace(/\/\.git\/?$/, "").replace(/\.git$/, "").split("/").pop();

function loadSet(name) {
  try { return new Set(JSON.parse(localStorage.getItem(name) ?? "[]")); } catch { return new Set(); }
}

export class Tree {
  init(cx) {
    this.git = {};
    this.looking = false;
    this.reading = false;
    this.folded = loadSet("folded");
    this.needsOnly = localStorage.getItem("needsOnly") === "1";
    cx.timer.every(2000, (cx) => this.look(cx));
    cx.timer.every(FLEET_MS, (cx) => this.readFleet(cx));
    this.look(cx);
    this.readFleet(cx);
  }

  // The tree is the layout's one long-lived part, so it alone refreshes the fleet the others read.
  readFleet(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async () => {
      try {
        await refreshFleet();
      } catch (e) {
        console.log(`overwatch fleet: ${e}`);
      } finally {
        this.reading = false;
      }
    });
  }

  look(cx) {
    if (this.looking) return;
    const ps = panes();
    const todo = [...new Set(spaces().map((s) => whereKey(s, ps)))]
      .filter((k) => !(k in this.git) && JSON.parse(k)[1]);
    if (!todo.length) return;
    this.looking = true;
    cx.spawn(async (cx) => {
      for (const k of todo) {
        try { this.git[k] = await repoOf(k); } catch { delete this.git[k]; }
      }
      this.looking = false;
      cx.notify();
    });
  }

  fold(id, cx) {
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  // Projects in Herdr's order of their first space: a repo's checkouts, or spaces sharing a folder
  // outside git. A project's main checkouts come before its linked worktrees.
  projects() {
    const ps = panes();
    const byKey = new Map();
    for (const s of spaces()) {
      const where = whereKey(s, ps);
      const g = this.git[where] ?? null;
      const key = g ? g.repo : place(s, ps) ? `folder:${where}` : `space:${s.id}`;
      const p = byKey.get(key) ?? { key, rows: [] };
      p.rows.push({ s, worktree: Boolean(g?.linked) });
      byKey.set(key, p);
    }
    return [...byKey.values()].map((p) => {
      const rows = [...p.rows.filter((r) => !r.worktree), ...p.rows.filter((r) => r.worktree)];
      return { ...p, rows, name: rows[0].worktree ? repoName(p.key) : rows[0].s.name };
    });
  }

  ordered() {
    return this.projects().flatMap((p) => p.rows);
  }

  caret(t, id, open) {
    return div().id(`fold-${id}`).w(14).flex_none().text_size(10).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); this.fold(id, cx); })
      .child(open ? "▾" : "▸");
  }

  row(t, id, depth, selected) {
    return h_flex().id(id).h(ROW).flex_none().pl(8 + depth * INDENT).pr(8).gap(7).items_center()
      .rounded(6).text_size(13)
      .when(selected, (el) => el.bg(t.selected))
      .when(!selected, (el) => el.hover((s) => s.bg(t.hover)));
  }

  // Folding a project hides its spaces; a click shows its first space.
  projectRow(t, p, status) {
    const open = !this.folded.has(p.key);
    const first = p.rows[0].s;
    return this.row(t, `project-${p.key}`, 0, false)
      .on_click(() => run("space.select", { id: first.id }))
      .child(this.caret(t, p.key, open))
      .child(mark(t, status))
      .child(div().flex_1().min_w(0).truncate().font_semibold()
        .text_color(p.rows.some((r) => r.s.active) ? t.foreground : t.muted).child(p.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(`${p.rows.length} spaces`));
  }

  spaceRow(t, { s, worktree }, depth) {
    const open = !this.folded.has(s.id);
    return this.row(t, `space-${s.id}`, depth, false)
      .on_click(() => run("space.select", { id: s.id }))
      .on_mouse_down("right", () => openOverlay({
        mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: s.id } },
      }))
      .child(this.caret(t, s.id, open))
      .when(worktree, (el) => el.child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.dim)))
      .child(mark(t, spaceMark(s, panes())))
      .child(div().flex_shrink(0).max_w(150).truncate().font_medium()
        .text_color(s.active ? t.foreground : t.muted).child(s.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(s.branch && s.branch !== s.name ? s.branch : ""))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(s.tabs.length)));
  }

  tabRow(t, space, tab, depth) {
    const open = !this.folded.has(tab.id);
    return this.row(t, `tab-${tab.id}`, depth, space.active && tab.active)
      .on_click(() => {
        run("space.select", { id: space.id });
        run("tab.select", { id: tab.id });
      })
      .child(this.caret(t, tab.id, open))
      .child(mark(t, tabMark(tab, panes())))
      .child(div().flex_1().min_w(0).truncate()
        .text_color(tab.active ? t.foreground : t.muted).child(tab.name))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(tab.panes)));
  }

  paneRow(t, space, p, depth) {
    return this.row(t, `pane-${p.pane}`, depth, false)
      .on_click(() => {
        run("space.select", { id: space.id });
        run("tab.select", { id: p.tab });
        run("pane.focus", { pane: p.pane });
      })
      .child(div().w(14).flex_none())
      .child(mark(t, paneMark(p)))
      .child(programIcon(p.program, 13, t.dim) ?? div().w(13).flex_none())
      .child(div().flex_1().min_w(0).truncate().text_size(12.5)
        .text_color(p.focused ? t.foreground : t.muted).child(paneName(p)));
  }

  rows(t) {
    const ps = panes();
    const wanted = (status) => !this.needsOnly || status === "blocked";
    const out = [];
    for (const project of this.projects()) {
      const grouped = project.rows.length > 1;
      if (grouped) {
        const status = strongest(project.rows.map((r) => spaceMark(r.s, ps)));
        if (!wanted(status)) continue;
        out.push(this.projectRow(t, project, status));
        if (this.folded.has(project.key)) continue;
      }
      for (const r of project.rows) {
        if (!wanted(spaceMark(r.s, ps))) continue;
        const depth = grouped ? 1 : 0;
        out.push(this.spaceRow(t, r, depth));
        if (this.folded.has(r.s.id)) continue;
        for (const tab of r.s.tabs) {
          if (!wanted(tabMark(tab, ps))) continue;
          out.push(this.tabRow(t, r.s, tab, depth + 1));
          if (this.folded.has(tab.id)) continue;
          for (const p of ps.filter((p) => p.tab === tab.id && p.terminal)) {
            if (!wanted(paneMark(p))) continue;
            out.push(this.paneRow(t, r.s, p, depth + 2));
          }
        }
      }
    }
    return out;
  }

  header(t) {
    const marks = panes().filter((p) => p.terminal).map(paneMark).filter(Boolean);
    const blocked = marks.filter((s) => s === "blocked").length;
    const working = marks.filter((s) => s === "working").length;
    return v_flex().flex_none().px(14).pt(12).pb(8).gap(6)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(11).font_semibold().text_color(t.dim).child("OVERWATCH"))
        .child(div().id("ow-space-new").px(6).rounded(4).text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => run("space.new"))
          .child("+")))
      .child(div().text_size(15).font_semibold()
        .text_color(blocked ? t.blocked : t.foreground)
        .child(blocked ? `${blocked} need${blocked === 1 ? "s" : ""} you` : "Nothing waits for you"))
      .child(h_flex().gap(10).items_center().text_size(11.5).text_color(t.muted)
        .child(`${working} working · ${marks.length} agents · ${spaces().length} spaces`)
        .child(div().flex_1())
        .child(div().id("ow-needs-only").px(6).h(20).flex().items_center().rounded(5)
          .when(this.needsOnly, (el) => el.bg(t.blocked + "26").text_color(t.blocked))
          .when(!this.needsOnly, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => {
            this.needsOnly = !this.needsOnly;
            localStorage.setItem("needsOnly", this.needsOnly ? "1" : "0");
            cx.notify();
          })
          .child(this.needsOnly ? "Show all" : "Needs you only")));
  }

  render() {
    const t = theme();
    const rows = this.rows(t);
    const ps = panes();
    setAgentOrder(this.ordered().flatMap((r) => r.s.tabs.flatMap((tab) =>
      ps.filter((p) => p.tab === tab.id && p.status && p.terminal).map((p) => p.terminal))));
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(this.header(t))
      .child(v_flex().flex_1().min_h(0).px(6).pb(12).overflow_y_scrollbar()
        .children(rows.length ? rows : [div().px(10).py(8).text_size(12).text_color(t.muted)
          .child(this.needsOnly ? "No agent needs you." : "No spaces yet.")]));
  }
}
