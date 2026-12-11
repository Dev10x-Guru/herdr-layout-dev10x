import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { agents, exec, openOverlay, panes, run, setAgentOrder, settings, setShared, shared, spaces, theme } from "herdr";
import { fleet, isGemini, peerName, refreshFleet, sessionAt } from "./fleet.js";
import { BOARD, openBoard } from "./board.js";
import { openHistory } from "./closed.js";
import { Desk, PULL_REQUESTS } from "./desk.js";
import { recordVisit } from "./history.js";
import { linkRef, mark, movedTo, strongest, tabStatus } from "./look.js";
import { NAME, NICKNAME, loadSettings, openOrchestrator, orchestratorSpace } from "./orchestrator.js";
import { prOf, ticketOf } from "./session.js";
import { openSettings } from "./settings.js";
import { loadTrackers, repoUrl, ticketLink } from "./trackers.js";
import { checksOf } from "./work.js";

const ROW = 28;
// PINNED's height until its border is dragged; past it, PINNED scrolls on its own.
const PIN_H = ROW * 8;
// The status block's height in layouts/dev10x.json, so the sidebar's footer lines up with it.
const STATUS_H = 26;
// A project root's name is larger than session rows (13) and bold, to stand out while scrolling.
const ROOT_TEXT = 15;
// Roots start at ROOT_PAD; a child's guide sits under the root's mark and its mark under the root's name.
const ROOT_PAD = 6;
const CHILD_PAD = 32;
const CLEAR = "#00000000";
// Every other project gets this much foreground over the rail, so a root and its children read as one band.
const BAND = "0a";
const FLEET_MS = 5000;
const PR_TTL_MS = 300000;
const NO_PR = new Set(["main", "master", "develop", "trunk"]);
const STOPPED = new Set(["idle", "done"]);

function place(space, ps) {
  const tabs = new Set(space.tabs.map((t) => t.id));
  return ps.find((p) => tabs.has(p.tab) && p.cwd)?.cwd || space.folder;
}

const whereKey = (space, folder) => JSON.stringify([space.machine ?? null, folder]);

const folderName = (where) => (JSON.parse(where)[1] ?? "").split("/").filter(Boolean).pop() ?? "";

// The repo a folder belongs to, and whether the folder is a linked worktree of it.
async function repoOf(key) {
  const [on, cwd] = JSON.parse(key);
  const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-toplevel"], { cwd, on });
  if (r.code !== 0) return null;
  const [common, top] = r.stdout.trim().split("\n");
  return { repo: JSON.stringify([on, common]), linked: common !== `${top}/.git` };
}

const repoName = (repo) => JSON.parse(repo)[1].replace(/\/\.git\/?$/, "").replace(/\.git$/, "").split("/").pop();

export function loadList(name) {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function loadMap(name) {
  try {
    const value = JSON.parse(localStorage.getItem(name) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

const toggled = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);


const blockedFirst = (a, b) => Number(b.status === "blocked") - Number(a.status === "blocked");

const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

// The shown session and its project, for the status bar; the status bar asks back with REVEAL.
export const CURRENT = "dev10x.current";
export const REVEAL = "dev10x.reveal";
const VISITS = "dev10x.visits";
const REFS = "dev10x.refs";
// Herdr keeps a sidebar copy per space it has shown. One of them, the leader, does the
// window's background work; the others only draw. setShared re-renders every mod, so the
// lease is renewed rarely, and a closing leader gives it up at once.
const LEADER = "dev10x.sidebar.leader";
const LEASE_MS = 10000;
const LEASE_LOST_MS = 25000;

export class Sidebar {
  init(cx) {
    this.git = {};
    this.looking = false;
    this.prs = {};
    this.id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    this.leader = false;
    this.desk = new Desk();
    this.desk.start(cx, (cx) => this.fetchPrs(cx), [PULL_REQUESTS]);
    this.fetching = false;
    this.reading = false;
    this.hovered = null;
    this.dragging = null;
    this.scroll = ScrollHandle.new();
    this.rowAt = {};
    this.revealed = shared(REVEAL)?.n ?? 0;
    this.named = new Map();
    this.shown = [];
    this.query = "";
    this.needsOnly = false;
    this.folded = new Set(loadList("folded"));
    this.pins = loadList("pins");
    this.projectPins = loadList("projectPins");
    this.order = loadList("order");
    this.sessionOrder = loadMap("sessionOrder");
    this.hide = localStorage.getItem("hide") === "1";
    this.pinScroll = ScrollHandle.new();
    this.pinH = Number(localStorage.getItem("pinH")) || PIN_H;
    this.input = InputState.new({ placeholder: "Filter by name, branch, ticket" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); cx.notify(); });
    cx.timer.every(2000, (cx) => this.look(cx));
    cx.timer.every(1000, (cx) => {
      const was = this.leader;
      this.leader = this.lead();
      if (!this.leader) return;
      if (!was) {
        this.readFleet(cx);
        this.fetchPrs(cx);
      }
      const projects = this.projects();
      this.publishCurrent(projects);
      this.nameTabs(projects);
      this.publishRefs(projects);
      this.publishBoard(projects);
      this.countVisit();
    });
    cx.timer.every(FLEET_MS, (cx) => this.leader && this.readFleet(cx));
    cx.timer.every(30000, (cx) => this.fetchPrs(cx));
    this.look(cx);
  }

  // The lease names its holder and when it was last renewed. Taking a free or lost lease
  // counts from the next tick, so of two copies taking it at once only the last one leads.
  lead() {
    const now = Date.now();
    const lease = shared(LEADER);
    if (lease?.id === this.id) {
      if (now - lease.at > LEASE_MS) setShared(LEADER, { id: this.id, at: now });
      return true;
    }
    if (lease && now - lease.at < LEASE_LOST_MS) return false;
    setShared(LEADER, { id: this.id, at: now });
    return false;
  }

  async close() {
    if (shared(LEADER)?.id === this.id) setShared(LEADER, null);
  }

  save(name, list) {
    this[name] = list;
    localStorage.setItem(name, JSON.stringify(list));
  }

  look(cx) {
    if (this.looking) return;
    const ps = panes();
    const list = agents();
    const wheres = spaces().flatMap((space) => [
      whereKey(space, place(space, ps)),
      ...this.sessionsOf(space, ps, list).map((s) => s.where),
    ]);
    const todo = [...new Set(wheres)].filter((k) => !(k in this.git) && JSON.parse(k)[1]);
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

  readFleet(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async () => {
      try {
        await refreshFleet();
      } catch (e) {
        console.log(`dev10x fleet: ${e}`);
      } finally {
        this.reading = false;
      }
    });
  }

  // PR numbers for the rows: local spaces only. The desk daemon keeps them fresh and pushes
  // changes, so the sidebar only says which branches it shows; without the daemon, at most
  // one `gh` call per branch every 5 min.
  fetchPrs(cx) {
    if (this.fetching) return;
    const wanted = this.projects().flatMap((p) => p.sessions)
      .filter((s) => !s.space.machine && s.cwd && s.branch && !NO_PR.has(s.branch));
    if (!wanted.length) return;
    if (this.desk.online) {
      if (!this.leader) return;
      this.desk.send("Watch", { pullRequests: wanted.map((s) => ({ cwd: s.cwd, branch: s.branch })) });
      return;
    }
    this.fetching = true;
    cx.spawn(async (cx) => {
      await loadTrackers();
      for (const s of wanted) {
        await repoUrl(s.cwd);
        this.prs[`${s.cwd}\n${s.branch}`] = await prOf(s.cwd, s.branch, PR_TTL_MS).catch(() => null);
      }
      this.fetching = false;
      cx.notify();
    });
  }

  prFor(cwd, branch) {
    const pushed = this.desk.pr(cwd, branch);
    return pushed !== undefined ? pushed : this.prs[`${cwd}\n${branch}`] ?? null;
  }

  // A session is a tab with an agent, a running Claude session or Gemini CLI. A space with none is
  // one quiet row, so a worktree nobody works in right now stays reachable.
  sessionsOf(space, ps, list) {
    const paneOf = (tab) => {
      const terminals = ps.filter((p) => p.tab === tab.id && p.terminal);
      const agent = list.find((a) => a.tab === tab.id);
      return terminals.find((p) => sessionAt(p.terminal)) ?? terminals.find(isGemini)
        ?? terminals.find((p) => p.pane === agent?.pane) ?? terminals.find((p) => p.focused) ?? terminals[0];
    };
    const row = (tab, label, status, session) => {
      const pane = paneOf(tab);
      const branch = pane?.branch ?? space.branch;
      const cwd = pane?.cwd ?? null;
      // A Claude session belongs where it runs, not where its space's first terminal was opened.
      const where = whereKey(space, session?.cwd || cwd || place(space, ps));
      return {
        key: tab.id, space, tab, address: pane?.terminal ?? null, agents: list.filter((a) => a.tab === tab.id), status, branch, cwd, where, label, session,
        ticket: ticketOf(branch) ?? ticketOf(session?.name), pr: this.prFor(cwd, branch),
      };
    };
    const busy = space.tabs.filter((tab) => {
      const pane = paneOf(tab);
      return sessionAt(pane?.terminal) || isGemini(pane) || list.some((a) => a.tab === tab.id);
    });
    if (!busy.length) {
      const tab = space.tabs.find((t) => t.active) ?? space.tabs[0];
      return tab ? [row(tab, space.name, null, null)] : [];
    }
    return busy.map((tab) => {
      const session = sessionAt(paneOf(tab)?.terminal);
      const label = session?.name || (tab.named ? tab.name : null) || (busy.length > 1 ? `${space.name} ${tab.index}` : space.name);
      return row(tab, label, tabStatus(tab, ps), session);
    });
  }

  // Projects are repos: a repo's main checkout and its linked worktrees fold into one.
  // Sessions in the same folder outside git are one project too. Each session is placed by
  // its own folder, so one space can feed several projects.
  projects() {
    const ps = panes();
    const list = agents();
    const byKey = new Map();
    const keyOf = (space, where) => {
      const g = this.git[where] ?? null;
      return { g, key: g ? g.repo : JSON.parse(where)[1] ? `folder:${where}` : `space:${space.id}` };
    };
    for (const space of spaces()) {
      const own = keyOf(space, whereKey(space, place(space, ps)));
      for (const s of this.sessionsOf(space, ps, list)) {
        const { key } = keyOf(space, s.where);
        const p = byKey.get(key) ?? { key, main: null, spaces: [], sessions: [], natural: byKey.size };
        if (!p.main && own.key === key && (!own.g || !own.g.linked)) p.main = space;
        if (!p.spaces.includes(space)) p.spaces.push(space);
        p.sessions.push(s);
        byKey.set(key, p);
      }
    }
    return [...byKey.values()].map((p) => {
      const name = p.main?.name ?? (p.key.startsWith("space:") ? p.spaces[0].name
        : p.key.startsWith("folder:") ? folderName(p.key.slice(7)) : repoName(p.key));
      for (const s of p.sessions) s.project = name;
      return { ...p, name, home: p.main ?? p.spaces[0], status: strongest(p.sessions.map((s) => s.status)) };
    });
  }

  arranged(projects) {
    const rank = (p) => {
      const at = this.order.indexOf(p.key);
      return at < 0 ? this.order.length : at;
    };
    return [...projects].sort((a, b) =>
      Number(!this.projectPins.includes(a.key)) - Number(!this.projectPins.includes(b.key))
      || rank(a) - rank(b)
      || blockedFirst(a, b)
      || a.natural - b.natural);
  }

  matches(words) {
    const needle = this.query.trim().toLowerCase();
    return !needle || words.filter(Boolean).join(" ").toLowerCase().includes(needle);
  }

  visible(s) {
    if (this.needsOnly && s.status !== "blocked") return false;
    if (this.hide && (!s.status || STOPPED.has(s.status))) return false;
    return this.matches([s.label, s.tab.name, s.space.name, s.branch, s.ticket, s.project]);
  }

  open(s) {
    run("space.select", { id: s.space.id });
    run("tab.select", { id: s.tab.id });
  }

  // Herdr's own lists (Go to…, palette) show a tab's name, and an unnamed tab is just its
  // number, so a tab running a Claude session is named after it. A name the person gave a
  // tab is kept; one this mod gave follows the session's renames.
  nameTabs(projects) {
    for (const p of projects) {
      for (const s of p.sessions) {
        const name = s.session?.name;
        if (!name || s.tab.name === name) continue;
        if (s.tab.named && this.named.get(s.tab.id) !== s.tab.name) continue;
        this.named.set(s.tab.id, name);
        run("tab.rename", { id: s.tab.id, name });
      }
    }
  }

  // Each time a tab becomes the shown one counts as a visit; dev10x-goto lists the tabs
  // visited most first. Tabs that are gone drop out.
  countVisit() {
    const tab = spaces().find((s) => s.active)?.tabs.find((t) => t.active);
    if (!tab || tab.id === this.visiting) return;
    this.visiting = tab.id;
    recordVisit(tab.id);
    const ids = new Set(spaces().flatMap((s) => s.tabs.map((t) => t.id)));
    const kept = Object.fromEntries(Object.entries(shared(VISITS) ?? {}).filter(([id]) => ids.has(id)));
    kept[tab.id] = { count: (kept[tab.id]?.count ?? 0) + 1, last: Date.now() };
    setShared(VISITS, kept);
  }

  // Each tab's ticket and PR number, for Go to… to search; written only when they change.
  publishRefs(projects) {
    const refs = {};
    for (const s of projects.flatMap((p) => p.sessions)) {
      if (s.ticket || s.pr) refs[s.tab.id] = { ticket: s.ticket ?? null, pr: s.pr?.number ?? null };
    }
    const text = JSON.stringify(refs);
    if (text === this.refsText) return;
    this.refsText = text;
    setShared(REFS, refs);
  }

  // Every session as a board card, written only when one changes.
  publishBoard(projects) {
    const cards = projects.flatMap((p) => p.sessions.map((s) => ({
      key: s.key, space: s.space.id, tab: s.tab.id, address: s.address, cwd: s.cwd, label: s.label, project: p.name,
      status: s.status, ticket: s.ticket, since: s.tab.changed_at, claude: !!s.session,
      pr: s.pr ? {
        number: s.pr.number, state: s.pr.state, review: s.pr.reviewDecision || null,
        mergeable: s.pr.mergeable ?? null, checks: checksOf(s.pr.statusCheckRollup),
      } : null,
    })));
    const text = JSON.stringify(cards);
    if (text === this.boardText) return;
    this.boardText = text;
    setShared(BOARD, cards);
  }

  publishCurrent(projects) {
    const p = projects.find((p) => p.sessions.some((s) => s.space.active && s.tab.active));
    const s = p?.sessions.find((s) => s.space.active && s.tab.active);
    const next = s ? { project: p.name, projectKey: p.key, label: s.label, name: peerName(s.session) ?? s.label, key: s.key } : null;
    if (JSON.stringify(next) !== JSON.stringify(shared(CURRENT) ?? null)) setShared(CURRENT, next);
  }

  // The status bar asked to show a row: unfold its project so the row exists, then scroll to it.
  takeReveal() {
    const ask = shared(REVEAL);
    if (!ask || ask.n === this.revealed) return null;
    this.revealed = ask.n;
    if (ask.projectKey) {
      this.folded.delete(ask.projectKey);
      localStorage.setItem("folded", JSON.stringify([...this.folded]));
    }
    return ask.key;
  }

  hover(id) {
    return (hovered, cx) => {
      if (hovered) this.hovered = id;
      else if (this.hovered === id) this.hovered = null;
      cx.notify();
    };
  }

  row(t, id, pad, selected) {
    return h_flex().id(id).h(ROW).flex_none().pl(pad).pr(6).gap(7).items_center()
      .text_size(13).border_l(2)
      .on_hover(this.hover(id))
      .when(selected, (el) => el.bg(t.selected).border_color(t.foreground))
      .when(!selected, (el) => el.border_color(CLEAR).hover((s) => s.bg(t.hover)));
  }

  // One project's rows on a shared background, alternating down the rail. Each row stays a direct
  // child of the scroll area, so the status bar can scroll to any one of them.
  band(t, index, rows) {
    return rows.map((row, i) => v_flex().flex_none()
      .when(i === 0, (el) => el.border_t(1).border_color(t.border))
      .when(index % 2 === 1, (el) => el.bg(t.foreground + BAND))
      .child(row));
  }

  control(t, id, label, onClick) {
    return div().id(id).flex_none().px(4).h(20).flex().items_center().rounded(3)
      .text_size(11.5).text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(label);
  }

  caret(t, id, open) {
    return div().id(`dx-fold-${id}`).w(14).flex_none().text_size(10).text_color(t.dim)
      .hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
        localStorage.setItem("folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(open ? "▾" : "▸");
  }

  // Ticket and PR in the accent hue, each opening its page; the agent count stays quiet.
  refs(t, s) {
    const ticket = s.label.includes(s.ticket ?? "\0") ? null : s.ticket;
    return [
      s.agents.length > 1 ? div().flex_none().text_size(11).text_color(t.muted).child(`${s.agents.length} agents`) : null,
      ticket ? linkRef(t, `dx-tk-${s.key}`, ticket, ticketLink(ticket, s.cwd)?.url ?? null) : null,
      s.pr ? linkRef(t, `dx-pr-${s.key}`, `#${s.pr.number}`, s.pr.url) : null,
    ].filter(Boolean);
  }

  sessionPin(t, s) {
    const pinned = this.pins.includes(s.key);
    return this.control(t, `dx-pin-${s.key}`, pinned ? "★" : "☆", (cx) => {
      this.save("pins", toggled(this.pins, s.key));
      cx.notify();
    });
  }

  // Moves a project to where another is and saves the whole order. Projects hidden by a filter
  // keep their places; ones the saved order doesn't name yet join in the order they're shown.
  dropProject(dragged, target) {
    const order = [...this.order, ...this.shown.filter((k) => !this.order.includes(k))];
    this.save("order", movedTo(order, dragged, target));
  }

  // Pinned sessions keep the order they're dragged into; the pins list is that order.
  dropPin(dragged, target) {
    this.save("pins", movedTo(this.pins, dragged, target));
  }

  // A project's sessions keep their own saved order, apart from the pinned one. Sessions the
  // saved order doesn't name yet join in the order they're shown.
  dropSession(project, shown, dragged, target) {
    const saved = this.sessionOrder[project] ?? [];
    const order = [...saved, ...shown.filter((k) => !saved.includes(k))];
    this.save("sessionOrder", { ...this.sessionOrder, [project]: movedTo(order, dragged, target) });
  }

  // A drag starts only on a row's grip (`grip`) and lands on another row of the same scope
  // (project roots, pinned sessions, or one project's sessions), so a click on the row itself
  // only opens it.
  draggable(t, el, id, key, scope, drop) {
    const target = this.dragging?.scope === scope && this.dragging.key !== key && this.hovered === id;
    return el.on_mouse_up("left", (_e, cx) => {
        const dragged = this.dragging;
        this.dragging = null;
        if (dragged?.scope === scope && dragged.key !== key) {
          cx.stop_propagation();
          drop(dragged.key, key);
        }
        cx.notify();
      })
      .when(target, (el) => el.border_color(t.accent).bg(t.hover));
  }

  // The handle at a row's left edge: a press picks the row up. A folding project's caret is its
  // grip; a leaf shows `≡` while hovered, and otherwise `rest` (a spacer or the tree line).
  grip(t, rowId, key, scope, rest = null) {
    const handle = div().id(`${rowId}-grip`).w(14).flex_none().text_size(12).text_color(t.dim)
      .cursor_grab().hover((s) => s.text_color(t.foreground))
      .child(this.hovered === rowId || this.dragging?.key === key ? "≡" : "");
    return this.lift(rest && this.hovered !== rowId ? div().w(14).flex_none().child(rest) : handle, key, scope);
  }

  lift(el, key, scope) {
    return el.on_mouse_down("left", (_e, cx) => {
      this.dragging = { scope, key };
      cx.notify();
    });
  }

  dragProject(t, el, id, key) {
    return this.draggable(t, el, id, key, "project", (dragged, target) => this.dropProject(dragged, target));
  }

  projectControls(t, p, withPin) {
    const pinned = this.projectPins.includes(p.key);
    const id = p.home.id;
    const move = (step) => (cx) => {
      const other = this.shown[this.shown.indexOf(p.key) + step];
      if (other) this.dropProject(p.key, other);
      cx.notify();
    };
    return [
      withPin ? this.control(t, `dx-ppin-${id}`, pinned ? "★" : "☆", (cx) => {
        this.save("projectPins", toggled(this.projectPins, p.key));
        cx.notify();
      }) : null,
      this.control(t, `dx-up-${id}`, "↑", move(-1)),
      this.control(t, `dx-down-${id}`, "↓", move(1)),
      this.control(t, `dx-new-${id}`, "+", () => {
        run("space.select", { id });
        if (p.key.startsWith("[")) {
          openOverlay({ mod: "dev10x-new", kind: "popup", width: 560, height: 520, props: { repo: p.key } });
        } else {
          openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
        }
      }),
    ].filter(Boolean);
  }

  // `drag`: the scope and drop for reordering the row among its siblings.
  sessionRow(t, s, child, withProject, drag) {
    const id = `dx-s-${s.key}`;
    const selected = s.space.active && s.tab.active;
    return this.draggable(t, this.row(t, id, child ? CHILD_PAD : ROOT_PAD, selected), id, s.key, drag.scope, drag.drop)
      .on_click(() => this.open(s))
      .child(this.grip(t, id, s.key, drag.scope, child ? div().w(1).h(ROW).bg(t.border) : null))
      .child(mark(t, s.status))
      .child(div().flex_1().min_w(0).truncate()
        .text_color(selected ? t.foreground : t.muted)
        .when(selected, (el) => el.font_semibold())
        .child(s.label))
      .when(withProject && s.project !== s.label,
        (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(s.project)))
      .children(this.refs(t, s))
      .when(this.hovered === id, (el) => el.child(this.sessionPin(t, s)));
  }

  // A project with one shown session is one row: the project, and that session's details.
  singleRow(t, p, s) {
    const id = `dx-p-${p.home.id}`;
    const selected = s.space.active && s.tab.active;
    return this.dragProject(t, this.row(t, id, ROOT_PAD, selected), id, p.key)
      .on_click(() => this.open(s))
      .child(this.grip(t, id, p.key, "project"))
      .child(mark(t, s.status))
      .child(div().flex_shrink(0).max_w(150).truncate().text_size(ROOT_TEXT).font_bold().text_color(t.foreground).child(p.name))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .child(s.label !== p.name ? s.label : ""))
      .children(this.refs(t, s))
      .when(this.hovered === id, (el) => el
        .child(this.sessionPin(t, s))
        .children(this.projectControls(t, p, false)));
  }

  projectRow(t, p, count) {
    const id = `dx-p-${p.home.id}`;
    const open = !this.folded.has(p.key);
    // The row shows the project's main space; only the caret folds it.
    return this.dragProject(t, this.row(t, id, ROOT_PAD, false), id, p.key)
      .on_click(() => run("space.select", { id: p.home.id }))
      .child(this.lift(this.caret(t, p.key, open).cursor_grab(), p.key, "project"))
      .child(mark(t, p.status))
      // Project roots are bold in full foreground, so they stand out while scrolling.
      .child(div().flex_1().min_w(0).truncate().text_size(ROOT_TEXT).font_bold().text_color(t.foreground).child(p.name))
      .when(this.projectPins.includes(p.key) && this.hovered !== id,
        (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child("★")))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(count)))
      .when(this.hovered === id, (el) => el.children(this.projectControls(t, p, true)));
  }

  elsewhereRow(t, s) {
    return h_flex().id(`dx-out-${s.sessionId}`).h(ROW).flex_none().pl(28).pr(6).gap(7).items_center().text_size(13)
      .child(mark(t, "blocked"))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(s.name))
      .child(div().flex_none().text_size(10.5).text_color(t.dim).child(s.waitingFor ?? "waiting"));
  }

  groupHead(t, text) {
    return div().flex_none().px(8).pt(10).pb(3).text_size(10.5).font_semibold().text_color(t.dim).child(text);
  }

  // Rows in sidebar order, the projects' keys as shown (for moving), and the agents in that order.
  build(t, projects) {
    const rows = [];
    const order = [];
    this.shown = [];
    this.rowAt = {};
    const at = (key, offset = 0) => { this.rowAt[key] ??= rows.length + offset; };
    // The Orchestrator has its own row above everything, filter or not, and nowhere else.
    // It is found by its space or by its Claude session's name, wherever it was started.
    const conductor = orchestratorSpace()?.id;
    const isOrchestrator = (s) => s.space.id === conductor || s.session?.name === NAME;
    const own = projects.flatMap((p) => p.sessions).filter(isOrchestrator);
    order.push(...own.flatMap((s) => s.agents));
    const head = [this.orchestratorRow(t, own[0] ?? null)];
    projects = projects.map((p) => ({ ...p, sessions: p.sessions.filter((s) => !isOrchestrator(s)) }));
    const pinned = projects.flatMap((p) => p.sessions).filter((s) => this.pins.includes(s.key) && this.visible(s))
      .sort((a, b) => this.pins.indexOf(a.key) - this.pins.indexOf(b.key));
    const pinDrag = { scope: "pins", drop: (dragged, target) => this.dropPin(dragged, target) };
    // PINNED has its own scroll area; `pinAt` finds a pinned row in it.
    this.pinAt = Object.fromEntries(pinned.map((s, i) => [`s:${s.key}`, i]));
    const pins = this.band(t, 0, pinned.map((s) => this.sessionRow(t, s, false, true, pinDrag)));
    order.push(...pinned.flatMap((s) => s.agents));
    let bands = 0;
    for (const p of projects) {
      const saved = this.sessionOrder[p.key] ?? [];
      const rank = (s) => (saved.includes(s.key) ? saved.indexOf(s.key) : saved.length);
      const sessions = p.sessions.filter((s) => !this.pins.includes(s.key) && this.visible(s))
        .sort((a, b) => rank(a) - rank(b) || blockedFirst(a, b));
      if (!sessions.length) continue;
      const keys = sessions.map((s) => s.key);
      const drag = { scope: `s:${p.key}`, drop: (dragged, target) => this.dropSession(p.key, keys, dragged, target) };
      this.shown.push(p.key);
      order.push(...sessions.flatMap((s) => s.agents));
      const open = sessions.length === 1 || !this.folded.has(p.key);
      at(`p:${p.key}`);
      sessions.forEach((s, i) => at(`s:${s.key}`, open ? i + (sessions.length > 1) : 0));
      const group = sessions.length === 1
        ? [this.singleRow(t, p, sessions[0])]
        : [this.projectRow(t, p, sessions.length),
          ...(open ? sessions.map((s) => this.sessionRow(t, s, true, false, drag)) : [])];
      rows.push(...this.band(t, bands++, group));
    }
    const out = fleet().elsewhere
      .filter((s) => s.status === "waiting" && this.matches([s.name, s.cwd, ticketOf(s.name)]));
    if (out.length) {
      rows.push(this.groupHead(t, "OUTSIDE THIS WINDOW"));
      rows.push(...out.map((s) => this.elsewhereRow(t, s)));
    }
    return { head, pins, rows, order };
  }

  // Opens the running Orchestrator, else starts it in the knowledge base, else asks for one.
  orchestratorRow(t, s) {
    const id = "dx-orchestrator";
    const selected = Boolean(s?.space.active && s?.tab.active);
    return this.row(t, id, ROOT_PAD, selected)
      .on_click((_e, cx) => {
        if (s) return this.open(s);
        cx.spawn(async () => {
          const { kb } = await loadSettings();
          if (!kb) return openSettings();
          await openOrchestrator(kb).catch((e) => { console.log(`dev10x orchestrator: ${e}`); openSettings(); });
        });
      })
      .child(div().w(14).flex_none().text_size(12).text_color(t.accent).child("◎"))
      .child(s ? mark(t, s.status) : div())
      .child(div().flex_1().min_w(0).truncate().text_size(ROOT_TEXT).font_bold().text_color(t.foreground).child("Orchestrator"))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(s ? NICKNAME : "Start"));
  }

  // PROJECTS' header is the border between the two areas: drag it to give one more room.
  projectsHead(t, withPins) {
    const resizing = Boolean(this.resizing);
    return h_flex().id("dx-projects-head").flex_none().pl(8).pr(8).pt(10).pb(3).items_center()
      .when(withPins, (el) => el.border_t(1).border_color(resizing ? t.accent : t.border).cursor_row_resize()
        .hover((s) => s.border_color(t.accent))
        .on_mouse_down("left", (e, cx) => {
          this.resizing = { y: e.position.y, h: this.pinScroll.viewport_size().height };
          cx.notify();
        }))
      .child(div().flex_1().text_size(10.5).font_semibold().text_color(t.dim).child("PROJECTS"))
      .when(withPins, (el) => el.child(div().text_size(11).text_color(resizing ? t.accent : t.dim).child("⇕")));
  }

  // Over the top or bottom edge of a list with rows out of view: a bar instead of an
  // always-shown scrollbar. It floats over the rows, so showing it never moves them. A click
  // shows the page before or after. Sizes are the last layout's, so a wheel turn re-renders.
  more(t, id, handle, count, up) {
    const view = handle.viewport_size().height;
    const top = handle.offset().y;
    const hidden = up ? top : handle.content_size().height - top - view;
    if (!count || !view || hidden <= 1) return null;
    return h_flex().id(id).absolute().left(0).right(0).h(20).px(8).gap(6).items_center().cursor_pointer()
      .when(up, (el) => el.top(0).border_b(1)).when(!up, (el) => el.bottom(0).border_t(1))
      .border_color(t.border).bg(t.chrome).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        handle.scroll_to_item(up
          ? Math.max(0, Math.floor((top - view) / ROW))
          : Math.min(count - 1, Math.floor((top + view * 2) / ROW) - 1));
        cx.notify();
      })
      .child(div().flex_1().h(1).bg(t.dim))
      .child(div().flex_none().text_size(11).text_color(t.foreground).child(`${up ? "▲" : "▼"} ${Math.ceil(hidden / ROW)} more`))
      .child(div().flex_1().h(1).bg(t.dim));
  }

  // Follows a drag of PROJECTS' header anywhere in the window; the height is remembered.
  resize(e, cx) {
    if (!this.resizing) return;
    if (e.pressed_button !== "left") return this.stopResize(cx);
    const moved = (e.position.y - this.resizing.y) / (settings().zoom || 1);
    this.pinH = Math.max(ROW, Math.round(this.resizing.h + moved));
    cx.notify();
  }

  stopResize(cx) {
    if (!this.resizing) return;
    this.resizing = null;
    localStorage.setItem("pinH", String(this.pinH));
    cx.notify();
  }

  headline(t, blocked) {
    if (!blocked) {
      if (this.needsOnly) this.needsOnly = false;
      return div().text_size(17).font_bold().text_color(t.foreground).child("Nothing waits for you");
    }
    return h_flex().id("dx-needs").gap(7).px(6).py(3).ml(-6).items_center().rounded(3).border(1)
      .border_color(this.needsOnly ? t.blocked : t.chrome)
      .when(this.needsOnly, (el) => el.bg(t.blocked + "22"))
      .hover((s) => s.border_color(t.blocked))
      .on_click((_e, cx) => { this.needsOnly = !this.needsOnly; cx.notify(); })
      .child(div().flex_none().text_size(12).text_color(t.blocked).child("◆"))
      .child(div().flex_1().min_w(0).truncate().text_size(17).font_bold().text_color(t.blocked)
        .child(`${blocked} need${blocked === 1 ? "s" : ""} you`))
      .child(div().flex_none().text_size(11).text_color(t.muted).child(this.needsOnly ? "Show all" : "Show only these"));
  }

  meta(t, sessions) {
    const f = fleet();
    const counted = sessions.filter((s) => s.status);
    const working = counted.filter((s) => s.status === "working").length
      + f.elsewhere.filter((s) => s.status === "busy").length;
    // A footer level with the status bar under the terminals: same height, same top border.
    return h_flex().flex_none().h(STATUS_H).px(14).gap(7).items_center().border_t(1).border_color(t.border)
      .text_size(11.5).text_color(f.error ? t.ansi1 : t.muted)
      .child(div().size(7).flex_none().rounded(4).bg(f.error ? t.ansi1 : f.at ? t.working : t.dim))
      .child(div().flex_1().min_w(0).truncate().child(f.error
        ? "Can't read Claude sessions"
        : f.at ? `${clock(f.at)} · ${working} working · ${counted.length + f.elsewhere.length} in all` : "Reading sessions…"));
  }

  toggle(t, stopped) {
    return h_flex().id("dx-hide").flex_none().h(20).gap(8).items_center().text_size(11.5)
      .text_color(t.muted).hover((s) => s.text_color(t.foreground))
      .on_click((_e, cx) => {
        this.hide = !this.hide;
        localStorage.setItem("hide", this.hide ? "1" : "0");
        cx.notify();
      })
      .child(h_flex().w(26).h(14).p(2).flex_none().rounded(7)
        .bg(this.hide ? t.blocked : t.input)
        .when(this.hide, (el) => el.justify_end())
        .child(div().size(10).rounded(5).bg(t.chrome)))
      .child("Hide idle and done")
      .child(div().text_color(t.dim).child(String(stopped)));
  }

  header(t, sessions) {
    const blocked = sessions.filter((s) => s.status === "blocked").length
      + fleet().elsewhere.filter((s) => s.status === "waiting").length;
    const stopped = sessions.filter((s) => !s.status || STOPPED.has(s.status)).length;
    return v_flex().flex_none().px(14).pt(14).pb(8).gap(6)
      .child(h_flex().items_center().justify_between()
        .child(div().text_size(11).font_semibold().text_color(t.dim).child("DEV10X DESK"))
        .child(h_flex().gap(2).items_center()
          .child(div().id("dx-board").px(6).rounded(3).text_size(12).text_color(t.foreground)
            .hover((s) => s.bg(t.hover))
            .on_click(() => openBoard())
            .child("▦ Board"))
          .child(div().id("dx-history").px(6).rounded(3).text_size(12).text_color(t.foreground)
            .hover((s) => s.bg(t.hover))
            .on_click(() => openHistory())
            .child("↺ History"))
          .child(div().id("dx-settings").p(4).rounded(3).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => openSettings())
            .child(svg("mods/workspace-chrome/settings.svg").size(14).text_color(t.dim)))
          .child(div().id("dx-space-new").px(6).rounded(3).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click(() => run("space.new"))
            .child("+"))))
      .child(this.headline(t, blocked))
      .child(h_flex().h(30).mt(4).gap(6).items_center().border_b(1).border_color(t.input)
        .on_key_down((e, cx) => { if (e.key === "escape" && this.query !== "") { this.clearFilter(cx); cx.stop_propagation(); } })
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground))
        .when(this.query !== "", (row) => row.child(div().id("dx-filter-clear").px(6).rounded(3).text_size(14)
          .text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.clearFilter(cx))
          .child("×"))))
      .child(this.toggle(t, stopped));
  }

  clearFilter(cx) {
    this.input.set_value("");
    this.query = "";
    cx.notify();
  }

  render() {
    const t = theme();
    const projects = this.arranged(this.projects());
    const sessions = projects.flatMap((p) => p.sessions);
    const header = this.header(t, sessions);
    const reveal = this.takeReveal();
    const { head, pins, rows, order } = this.build(t, projects);
    setAgentOrder(order.map((a) => a.address));
    if (reveal && reveal in this.pinAt) this.pinScroll.scroll_to_item(this.pinAt[reveal]);
    else if (reveal && reveal in this.rowAt) this.scroll.scroll_to_item(this.rowAt[reveal]);
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .on_mouse_up("left", (_e, cx) => { if (this.dragging) { this.dragging = null; cx.notify(); } })
      .on_window_mouse_move((e, cx) => this.resize(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.stopResize(cx))
      .child(header)
      .child(v_flex().flex_none().pt(4).children(head))
      // PINNED and PROJECTS keep their headers and scroll apart, sharing the height.
      .when(pins.length > 0, (el) => el
        .child(this.groupHead(t, "PINNED"))
        // A definite height (not max_h): a scroll area that only caps its height never scrolls.
        .child(this.scrollArea(t, div().flex_none().h(Math.min(this.pinH, pins.length * ROW + 1)),
          v_flex().id("dx-pins").children(pins), this.pinScroll, pins.length, "dx-pins")))
      .child(this.projectsHead(t, pins.length > 0))
      .child(this.scrollArea(t, div().flex_1().min_h(0),
        v_flex().id("dx-rows").pb(12)
          .children(rows.length ? rows : [div().px(14).py(8).text_size(12).text_color(t.muted)
            .child(this.query || this.hide || this.needsOnly ? "No session matches that filter." : "No spaces yet.")]),
        this.scroll, rows.length, "dx-rows"))
      .child(this.meta(t, sessions));
  }

  // A scrolling list filling `box`, with the "more" bars floating over its edges.
  scrollArea(t, box, list, handle, count, id) {
    return box.relative().flex().flex_col()
      // track_scroll after overflow_y_scrollbar, or the handle reads all zeros.
      .child(list.flex_1().min_h(0).overflow_y_scrollbar().mode("hover").track_scroll(handle)
        .on_scroll_wheel((_e, cx) => cx.notify()))
      .children([this.more(t, `${id}-less`, handle, count, true), this.more(t, `${id}-more`, handle, count, false)]
        .filter(Boolean));
  }
}
