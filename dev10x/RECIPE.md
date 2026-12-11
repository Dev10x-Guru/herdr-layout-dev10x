# Dev10x desk

An everyday desk for working with many coding agents, with the navigation of
the Dev10x Session Overwatch page and Herdr's live terminals in the middle. On
the left, projects and the sessions running in them, with whatever waits for
you on top; in the middle, the shown tab's terminals; on the right, a dock with
the session's work, its question, files and changes. Either side panel can be
put away. It brings its own dark theme: Darcula greys with Solarized accents, and kitty's
terminal colors.

<!-- preview.png is not taken yet: a screenshot shows private terminal text. -->

## What you see

Left to right, filling the window under the system title bar:

1. **The sidebar**, 300px wide (drag between 220 and 520px), on `chrome`.
   - Header: "DEV10X DESK" (11px, `dim`) with `▦ Board` and `↺ History` (see **Board** and **History** below), a cog that opens Dev10x settings
     (with Herdr's settings one click away) and a `+` for a new space; a 17px bold
     line "Nothing waits for you", or `◆ N need(s) you` in `blocked` with a
     "Show only these" toggle; a meta line with a dot and
     "14:18 · 2 working · 51 in all" (11.5px, `muted`).
   - A filter with only a bottom border, "Filter by name, branch, ticket".
   - A switch "Hide idle and done" with the count it would hide.
   - Rows of 28px, square, with a 2px left bar (clear unless shown). The shown
     session has `selected` behind it, a `foreground` bar and a semibold name.
   - Each project is one band: its root row and its session rows share a
     background, a 1px `border` line on top. Every other band adds `foreground`
     at 4% (`#…0a`), so where one project ends is visible without reading names.
     - **Project** (a repo, its linked worktrees folded in; outside git, the
       sessions that share a folder). Each session is placed by its own folder,
       the Claude session's `cwd` first, so one space can feed several projects:
       a 14px caret slot,
       status mark, semibold name, session count. A project with one shown session
       is one row with the same slot and mark: the project, the session's name in
       11.5px `dim`, then its refs. Every root lines up the same way.
     - **Session**, under its project: a 1px `border` guide below the project's
       mark, then the status mark below the project's name, the name and refs
       (ticket when the name doesn't already carry it, `#PR`, "N agents" above
       one). A session can never sit where a root does, with or without a mark.
     - A space with no running session is one quiet row without a mark.
     - `◎ Orchestrator` on top, then "PINNED" when anything is pinned, then a
       "PROJECTS" header that stays put while the projects scroll.
     - "OUTSIDE THIS WINDOW" lists sessions that wait for you but run in no
       terminal here: mark, name, what they wait for.
2. **The middle**, the rest of the window.
   - A 36px tab bar on `chrome`: a left panel switch, tabs as 26px pills, `+`, a
     right panel switch. A hidden panel's switch is `dim`.
   - The shown tab's panes on `background` with 6px around them, 3px corners, and
     a 28px header: status mark, program icon, name, folder and branch.
   - A 26px status bar drawn as the Claude statusline's powerline: gruvbox cells
     (project orange, session `#665c54`, branch `#d79921`, ticket and PR aqua, CI
     green/amber/red, previews purple, session links faded purple, context blue, quota
     by fill) with a triangle (`powerline.svg`, no Nerd Font needed) between cells.
     It shows the shown session as `project › name [ref]`, then links: branch
     (its tree on GitHub), ticket, `PR #N`, CI (failing/running/passed, to the PR's checks),
     preview sites (the `environment_url` of the head commit's GitHub `Preview…`
     deployments, one link per Vercel project; with more than two, the starred one, else
     the first, plus a `+N ▾` menu listing all, where each can be starred ☆/★ and moved
     ↑/↓; order and stars are kept by project name), each `dev10x.link.<name>=<url>` label on the
     session's terminal, then context and plan quota: `ctx N%`, `5h N% ↻4h28m`,
     `7d N% ↻4d22h` (dim under 50%, amber from 50%, red from 80%; quota opens the
     plan-usage page). Claude Code gives these only to its statusline command, so the
     statusline must leave them per session in
     `/tmp/claude/status-line/session-<session_id>.json`:
     `jq -c '{at: now, context_window: {used_percentage: .context_window.used_percentage}, rate_limits}'`
     on its stdin. Without that file the bar shows `ctx Nk`, the last turn's input
     tokens from the transcript.
     A session adds its own link with `hc label $HC_TERMINAL_ID dev10x.link.gchat=<url>`.
   - Tickets link through rules in `~/.config/herdr-app/dev10x/trackers.json`:
     `{"trackers": [{"match": "\\b((?:PAY|QA)-\\d+)\\b", "url": "https://linear.app/acme/issue/$1"}]}`.
     The first rule that matches wins; `url` takes `$0`, `$1`… and `{repo}` (the folder's
     GitHub URL). Built in: `GH-N` → `{repo}/issues/N`.
3. **The dock**, 380px (280 to 900px), on `canvas`: a 36px row of pills over one
   panel at a time.
   - **Work:** tab status and name; branch, ticket, folder, session; the pull
     request with its checks; agents; tasks; what waits to run or runs; recent calls.
   - **Question:** the waiting session's question with an option per answer, a
     permission prompt's command, "Go to its terminal" and "Next waiting".
   - **Files** and **Changes:** Herdr's shipped panels.

## How it behaves

- **Status marks:** blocked is a pulsing `◆` in `blocked`, working a turning ring
  in `working`, done a check in `done`, idle a hollow ring in `idle`. A plain
  shell has no mark. A project takes its most urgent session's status, and a
  project with a waiting session sorts first after pins.
- **Names:** a tab, its row, its pane header and Work's title show the Claude session's
  current name (it follows `/rename` and the auto title); Herdr's own tab name only where
  no session runs.
- **Orchestrator (`orchestrator.js`):** a `◎ Orchestrator` row sits above PINNED and
  ignores the filter. It shows the session in the space named `orchestrator` or the Claude
  session named `orchestrator`, or starts `claude --name orchestrator` in that space, in
  the knowledge base folder from `~/.config/herdr-app/dev10x/orchestrator.json`
  (`{"kb": "/path"}`). Its first message gives it the job: keep its name and answer to the
  nickname "DJ" too, list the sessions (`hc ls`, ListAgents), reach them with
  SendMessage, join dev10x bus as `orchestrator` with callsign DJ, or propose installing
  `dev10x-comm@Dev10x-Guru` if no bus is set up, and report who waits. The row's right
  side shows "DJ". That session appears nowhere else in the tree.
- **Dev10x settings (`settings.js`):** Herdr's Settings has fixed sections, so the
  sidebar gear opens a Dev10x popup, with "Herdr settings…" one click away. It sets the
  knowledge base folder (typed or chosen), says whether it is an Obsidian vault and
  whether dev10x bus is installed (and copies its install commands), and starts or shows
  the Orchestrator. With no folder there, it links Obsidian's download page when the
  `obsidian` command is missing and offers to create a vault (`<drive>/KB/.obsidian`)
  on each cloud drive in the home folder (GDrive, Google Drive, Dropbox, OneDrive,
  pCloudDrive, Nextcloud, macOS CloudStorage), else `~/KB`.
- **PINNED and PROJECTS** each keep their header in place and scroll their own rows.
  PINNED takes up to eight rows (`PIN_H`); dragging PROJECTS' header (`⇕`) up or down
  gives one area room from the other, and the height (`pinH`) is remembered. PINNED gets
  a definite height, the smaller of `pinH` and its rows: a scroll area with only
  `max_h` grows to its content and never scrolls. Each area is a `relative` box holding
  the list (`overflow_y_scrollbar().mode("hover")`, then `track_scroll`: called before
  the scrollbar, the handle reads zeros) and, floating `absolute` over its bottom edge
  when rows are below, a 20px bar `── ▼ N more ──`, and over its top edge when scrolled
  down, `── ▲ N more ──` (N from the hidden height over `ROW`). A click scrolls a page
  that way. Floating, they never move the rows. The handle's sizes are the last
  layout's, so a wheel turn on the area re-renders to keep the bars right.
- **New session (`mods/dev10x-new/`):** a git project's `+` opens a field for an issue
  link, a ticket number or any task. Enter makes `<repo>-N` in `.worktrees/` next to the
  repo (branch `<repo>-N` from `origin/develop`, `development`, `trunk`, `main` or
  `master`, whichever exists first), opens a space there named after the ticket, the
  GitHub PR or issue number, or the first words, and starts the chosen agent with
  `/<skill> <text>` (or the text alone with "no skill"). Per repo it remembers the agent
  (Claude Code until changed), the starred skills and the five used last, shown as chips;
  "Find a skill…" searches every installed skill (`~/.claude/skills`, the newest cached
  version of each plugin, the repo's `.claude/skills`), and ☆ stars one for next time.
  With Gemini CLI chosen, the list is Gemini's slash commands instead: `*.toml` under the
  repo's `.gemini/commands`, `~/.gemini/commands` and `~/.gemini/extensions/*/commands`,
  a subfolder adding `folder:`; its stars and recent ones are kept apart
  (`skills:gemini:<repo>`, Claude's stay at `skills:<repo>`), and none is chosen at first.
  Projects outside git keep Herdr's new menu.
- **Go to… (`mods/dev10x-goto/`):** a copy of Herdr's `picker` with a FREQUENT group
  on top: the six tabs visited most, each visit worth half as much per week of age.
  The sidebar counts a visit each time a tab becomes the shown one, in shared
  `dev10x.visits` (`{tabId: {count, last}}`); closed tabs drop out. Those tabs are not
  repeated under their space. The filter also matches each tab's Claude session names,
  read from the sidebar's shared `dev10x.fleet` (`byAddress[terminal].name`, joined to
  tabs through `panes()`). Bind it with `"ctrl-shift-k": "mod.open:dev10x-goto"`.
  The sidebar publishes each tab's ticket and PR number in shared `dev10x.refs`, so
  typing `pay-1704` or `#2404` finds the session, and each row shows them.
- **Back and forward (`history.js`):** the tabs shown, in order, are a browser-like
  history in shared `dev10x.history`. The mouse's back and forward buttons walk it
  anywhere in the window, terminals included: the status bar observes the releases
  window-wide (`on_window_mouse_up`), and only it, so one press is one step. Closed
  tabs are skipped.
- **Open at the changed line (`link.js`):** Ctrl+click on a file path in a terminal
  opens it in the editor. A path without `:line` that Claude Code printed as
  `Update(path)` opens at the first line its diff added (or removed). The editor
  comes from `~/.config/herdr-app/dev10x/editor.json`
  (`{"open": [...], "open_at_line": [..., "{line}", "{path}"]}`), PyCharm by
  default. The layout lists the mod in `link_handlers`; remote terminals pass.
- **Prompt buttons (ask, reflect):** a press shows `…` while sending, `✓` once the
  text is in the terminal, and `✗` with the reason on hover. A second press while
  sending is ignored, so the prompt is never typed twice.
- **Tab names:** a tab running a Claude session is renamed after the session, so Herdr's
  own lists (Go to…, palette) show it instead of the tab's number. A name the person
  gave a tab is kept.
- **Clicks:** a session row selects its space and tab, and nothing else. A project row
  shows the project's main space; only its caret folds or unfolds it. In the status
  bar, the project scrolls the sidebar to its row, and the session scrolls to its row
  (unfolding the project) and copies the session's name as other Claude sessions
  address it, `name [ref]` (ref: the first 6 hex of sha256 of `session:` plus its
  messaging socket, as the Claude statusline shows); "name copied" shows for a moment. The sidebar keeps its scroll position across refreshes. A row's
  ticket and PR are links in `accent`. Keys: `"alt-n": "dev10x.next-waiting"` (the next
  waiting terminal, wrapping) and `"alt-g": "dev10x.focus-waiting"` in `keys.json`; the
  Question buttons show their key. Text in Work and Question can be selected and copied. A question option sends
  its keys to that terminal. Hovering a row shows pin, and on a project also
  `↑` `↓` to reorder and `+` for a new agent tab or worktree. A row is dragged by its
  grip at the left edge (the caret of a folding project, `≡` on a hovered leaf), so a
  click on the row only opens it; the target gets an `accent` border. The saved order names every
  project, so ones hidden by a filter keep their place. Sessions are dragged the same
  way, within their own list only: PINNED keeps its order in the `pins` list, and
  each project keeps its sessions' order in `sessionOrder`, apart from the pinned one.
  Sessions not yet placed follow, blocked first.
- **Hide and show:** the tab bar's two switches run `layout.toggle` on `sidebar`
  and `dx-side`, and Herdr remembers it. A hidden panel's switch shows `◆` while
  that panel has something waiting.
- **Rearranging the dock:** drag a pill onto another to move it there; the target
  gets an `accent` border, and a plain click still selects. The order is remembered.
- **A question comes forward once:** when the shown session starts waiting, the
  dock shows Question. Switching away stays switched until the next wait.
- **Remembered:** pins, project order, folds, PINNED's height and "Hide idle and done". The filter
  and "Show only these" last until reload.
- **Back after a reboot:** each terminal running a Claude session carries its id as
  the core label `dev10x.claude-session`. A reboot leaves the terminal a shell at
  the same address with its labels. The first time the layout sees such a terminal
  showing a shell whose session runs nowhere, it types `claude --resume <id>` there,
  one terminal a second so a reboot doesn't start every agent at once.
  A session ended while the layout watched drops its label and stays ended.
- **Board (`board.js`, role `board`):** `▦ Board` runs `tab.new {name: "Board", mod: "dev10x",
  props: {role: "board"}}`, or `tab.select`s the open one (a pane with `mod` dev10x titled
  Board). The sidebar publishes every session as a card in shared `dev10x.board` (only on
  change): keys, address, label, project, status, ticket, `tab.changed_at`, and the PR's
  state, `reviewDecision`, `mergeable` and `checksOf(statusCheckRollup)` (`gh pr view` asks for
  the two extra fields). Five columns on `chrome`, a 2px top line in the column's color: a card
  goes to the first that fits, blocked, working, ready to merge (open, no failed or running
  check, not CONFLICTING, review not CHANGES_REQUESTED or REVIEW_REQUIRED), in review (any
  other open PR), idle. Badges at `color + "26"` name what blocks the merge. For a Claude
  session the board reads the transcript every 15s through `sessionOf` and `load` (cached by
  size), as Overwatch's overview does (Dev10x-Claude PR 2021): the open question, tasks done of
  all with a bar of up to 12 steps and the task in progress, and the last paragraph cut at 220
  characters. With the desk daemon online it sends `Watch {transcripts}` instead and shows the
  daemon's `recaps` view; the header says live or direct, and `↻ Refresh` sends `Refresh`.
- **Desk daemon (`deskd/`, Go, `desk.js` in the mod):** one process per user, `127.0.0.1:47317`,
  token and port in `~/.config/herdr-app/dev10x/deskd.json` (0600, new token each start). The
  port is the single-instance lock. A bus runs commands (one handler each: `Watch`, `Refresh`,
  `RefreshPullRequest`, `RefreshRecap`) and publishes numbered events under one mutex; the `*`
  listener projects each event into views (`pullRequests`, `recaps`, `terminals`, `status`) as
  patches `{c, k, v}`, broadcasts them and records event plus durable patches in SQLite
  (modernc, WAL). `/ws`: hello with the token, a snapshot taken between events, then
  `{type: "event", seq, patches}`; commands answered `{type: "result", id, ok}`. herdr-core:
  `events.subscribe` over its unix socket, a resync on `missed` or reconnect, a `turn` event
  forces that folder's PR. PRs: `gh pr view` per watched folder and branch, TTL 30s, a failed
  call keeps the old value, unchanged results publish nothing. Transcripts: fsnotify on their
  folders, debounced, incremental reads of appended full lines; `git push` or `gh pr
  create|merge|ready|edit` forces the folder's PR. Watches expire after 3 minutes unseen.
  `desk.js` reconnects 1/2/5/10s; after two misses it runs `systemctl --user start` when the
  unit is enabled, else `hc run --bg --rm --no-parent --name dev10x-deskd`. The sidebar sends
  `Watch {pullRequests}` and prefers the daemon's PR (`prFor`), falling back to `gh pr view`.
- **History (`closed.js`, role `closed`, `deskd/sessions.go`):** `↺ History` in the sidebar
  header and on the board opens or reuses a tab named History (`openDeskTab`, shared with the
  board). The daemon follows `~/.claude/sessions/<pid>.json` (fsnotify, 500ms debounce, a
  sweep a minute) and every terminal change. Only `kind: "interactive"` files whose pid lives
  in `/proc` count; the newest `startedAt` wins for an id. `/proc/<pid>/stat` state `T` means
  suspended. Its terminal is the one whose foreground pid (`TerminalView.pid`, from hc's
  `foreground.pid`) is the session's pid or its parent (the shell after Ctrl+Z, or Herdr's
  `fish -ic` wrapper), else the one labeled `dev10x.claude-session=<id>`. Space, tab and
  "where" come from its `herdr.space`, `herdr.tab` and `where` labels and are kept after the
  session ends. `SessionChanged` upserts the durable `sessions` view (`live`, `suspended`,
  `ended`, `since`); `SessionForgotten` drops one. An ended session with no
  `~/.claude/projects/*/<id>.jsonl` is forgotten (resume would say "No conversation found"),
  checked again for every ended one at start. Kept: 200 ended, 30 days. Restore: suspended:
  `hc send <t> fg` when its terminal's program is a shell; ended: `hc send <t> "claude --resume
  <id>"` into that shell, else `tab.new {space, folder: cwd, name, argv: [claude, --resume, id]}`,
  or `space.new` when the space is gone. Both select the tab from the terminal's labels.
- **Gemini CLI:** Gemini has no `claude agents` of its own. A pane whose `program.key` is
  `gemini` is a session row (`isGemini` in `fleet.js`), and its status is the glyph
  Gemini puts first in the title with `ui.showStatusInTitle`: `✋` blocked, `✦` working,
  `◇` idle (`geminiStatus`, folded into `paneStatus`). Its terminal gets the label
  `dev10x.claude-session=gemini` (the label keeps its old name), and after a reboot the
  shell there gets `gemini --resume latest`, Gemini's newest session in that folder; only
  one terminal per folder, as the rest would resume the same session.

## Built from

- `layouts/dev10x.json`: a row of `sidebar` (block), `work` (column of `tabs`,
  `main` with `{"tab":"active"}`, `status`) and `dx-side` (column of `dx-switch`
  and the stack `dx-side-stack` with `dx-work`, `dx-question`, `files`, `changes`).
- `themes/dev10x.json`: dark Darcula greys for surfaces and text, Solarized
  colors for the status marks, and kitty's colors for the terminal (kitty's
  defaults on a `#232627` background), in hex. Being named like the
  layout, Settings offers it only there.
- `mods/dev10x/`, one part per `props.role`: `sidebar`, `tabs`, `pane`, `status`,
  `switch`, `work`, `question`. Shared: `fleet.js` (sessions), `session.js`
  (transcripts, PRs), `look.js` (marks, cards), three SVGs.
- Shipped mods: `files`, `changes`, `new-menu`, `menu`; icons from
  `workspace-chrome` and `pane`.
- Commands: `space.select`, `tab.select`, `tab.move`, `tab.rename`, `tab.close`,
  `pane.focus`, `pane.split`, `pane.zoom`, `pane.close`, `layout.select`,
  `layout.toggle`, `space.new`, `app.palette`.
- Programs: `claude agents --json` every 5s from the sidebar, shared with the other
  parts through `setShared`; `hc get` for each pane running Claude Code; `hc label`
  to keep its session id; `hc get` once on every other pane, when it shows a shell,
  and `hc send` to resume a lost session, with `sleep 1` between resumes; `hc keys`
  to answer; `git rev-parse`; `gh pr view` (its only network call); `ls`, `head`,
  `wc`, `tail`, `grep` and `sh` on transcripts under `~/.claude/projects/`.

## Watch out

- The app hot-reloads a mod when a file under `~/.config/herdr-app/mods/<mod>` changes,
  but not through a symlink: with the mod folder linked to a checkout, a broken save
  showed no error in `herdr-app status`, and the same save in a copied folder did. So
  `install.sh --watch` copies every second what changed (`find -newer` a stamp), instead
  of linking.
- Claude Code started in a shell reports nothing to Herdr: `agents()` is empty and
  `tab.status` null. Status comes from `claude agents --json`, joined on
  `foreground.pid` from `hc get`. Don't join on the folder: several sessions share
  one, and most sessions on a machine run in no terminal of this window.
- A session Herdr starts from a tab's `argv` (New agent, `space.new`, `tab.new`)
  runs under a `fish -ic` wrapper that stays the foreground process, so join on the
  session's pid or its parent's (`ps -o pid=,ppid=`, once per refresh), the exact
  pid first. Joining on the foreground pid alone leaves those agents unlinked.
- `pane.program.key` follows the foreground program, which keeps `hc get` to panes
  running Claude Code.
- A row is a tab with an agent or a Claude session. Other tabs show only in the tab
  bar, and a space with none is a quiet row, or its worktree would be unreachable.
- Don't use the shipped `tabs` mod. It closes a column named `panel` on every switch
  to a space without a saved panel, and it adds its own Files and Changes buttons.
- Sessions outside this window can't be opened or answered from here, and remote
  machines have no Claude status: the list is read locally.
- A permission prompt shows its command; answering it needs the terminal.
- Only a dark theme ships, so a light appearance still gets it. The theme picker wins
  over the layout's `theme`.
- There is no keyboard shortcut for the dock: editing `keys.json` would stop Herdr
  updating its default keys for that person. `ctrl-shift-b` toggles the sidebar.
- Don't look for lost sessions only on the first refresh: right after a reboot Herdr may not
  know yet what runs in a terminal, and that one look finds nothing. Look at each terminal
  until it shows a shell, and try again when `hc send` fails.
- A session ended while no window ran the layout keeps its label and comes back at the
  next load. Only sessions in this window's terminals come back; core keeps no other.
- Transcripts reach several MB: only the tail is scanned, so a task created before
  that window shows as "Task #N".
- The mod's `fetch` doesn't stream: push needs the `websocket` module. Each part instance
  opens its own connection (ten in a normal window).
- A daemon the mod started holds the port, and the systemd unit then exits at once and keeps
  restarting. That's why `desk.js` asks systemd first when the unit is enabled.
- A unit gets a bare PATH: set it in the unit and resolve `gh` to an absolute path at start.
- Herdr keeps a mod copy running for every space and tab it has shown (13 sidebars in a
  busy window), and `setShared` re-renders all of them. So one sidebar leads (lease
  `dev10x.sidebar.leader` in shared, renewed every 10s, lost after 25s, given up in
  `close`): only it polls `claude agents`, publishes, names tabs, counts visits and sends
  `Watch`. A hidden board reads nothing and renders an empty `div`. A part re-renders only
  for daemon patches to the collections it draws.
- `panes()` gives a mod's pane no title: find the Board tab by name in `spaces()`, as a tab
  with no terminal pane. Looking it up in `panes()` opened a new Board on every click.

## Done when

- `herdr-app check mods/dev10x` passes and `herdr-app status` lists no errors.
- A Claude Code session started in a shell shows a working ring while it runs, with
  its name on the row and its tasks in Work.
- A session waiting on a question moves the headline to `◆ 1 needs you`, brings
  Question forward, and an option's click answers it in its terminal.
- A session waiting in another program shows under "OUTSIDE THIS WINDOW".
- A linked worktree folds into its repo's project and stays reachable with no session.
- Both tab bar switches hide and bring back their panel, and the choice survives a restart.
- Dragging a dock pill onto another moves it, a click selects, and the order survives a reload.
- After a reboot, every terminal that ran a Claude session resumes it; one exited by hand
  stays a shell.
- `go -C deskd vet ./...` and `go -C deskd test -race ./...` pass; `curl 127.0.0.1:47317/health`
  counts the windows' connections, and `desk.db` gets `PullRequestRefreshed` and `RecapRead`
  events while the sidebar and board are open.
