# Requirements

Every request made for the Dev10x desk, in the order it was made. "Where" names
the page that describes how it behaves. A request that a later one changed says
so instead of being removed.

| # | Requirement | Where |
|---|-------------|-------|
| R1 | Everything for the desk lives in one `dev10x/` folder: layout, theme and mods. | [README](../README.md) |
| R2 | Ship only the Dev10x layout. | [README](../README.md) |
| R3 | Settings can be reached from the layout itself. | [Sidebar](sidebar.md#header) |
| R4 | After a reboot, every Claude session that ran in a terminal starts again. | [Sessions](sessions.md#back-after-a-reboot) |
| R5 | Tab names and tree rows show each Claude session's current name. | [Sessions](sessions.md#names) |
| R6 | A dark Solarized and Darcula theme with enough contrast, and kitty's terminal colors. Replaced by R60. | [Look](look.md) |
| R7 | A session sits in the tree under the repo it works in, not where its terminal first started. | [Sidebar](sidebar.md#projects-and-sessions) |
| R8 | The status bar shows the shown session and its project; clicking them scrolls the tree to their rows, and clicking the session copies the name other sessions address it by (`name [ref]`). | [Status bar](status-bar.md#the-shown-session) |
| R9 | The tree keeps its scroll position; it never jumps back to the top. | [Sidebar](sidebar.md#scrolling) |
| R10 | Keys reach the next waiting session, and text in the right dock can be selected. | [Sessions](sessions.md#keys) |
| R11 | Ticket and PR numbers in the tree are links; ticket rules are regular expressions in a settings file. | [Links](links.md#ticket-rules) |
| R12 | The status bar starts with two buttons: Ask (asks for decisions in one question widget) and Reflect (notes lessons learned). | [Status bar](status-bar.md#ask-and-reflect) |
| R13 | The preview link opens the pull request's preview site, not documentation. | [Links](links.md#preview-sites) |
| R14 | Selecting a session in the tree does not copy anything; copying happens only in the status bar. | [Sidebar](sidebar.md#clicks) |
| R15 | PINNED can stay visible while the tree scrolls (a pin toggle). Replaced by R38. | [Sidebar](sidebar.md#pinned-and-projects) |
| R16 | With more than two preview sites, the starred or first one shows, and the rest are in a menu that can be sorted and starred. | [Links](links.md#preview-sites) |
| R17 | The status bar shows context in percent, plan usage and the time to its reset. | [Status bar](status-bar.md#context-and-quota) |
| R18 | The status bar looks like the Claude statusline's powerline: buttons are powerline segments on a dark background, each ending in a `>` into the next. | [Status bar](status-bar.md) |
| R19 | Go to shows the most used sessions first. | [Sessions](sessions.md#go-to) |
| R20 | Clicking a project opens its main space and does not fold it; only the triangle folds. | [Sidebar](sidebar.md#clicks) |
| R21 | A new session from a project's `+` offers the last used skills, searches every installed skill and stars skills for next time. | [Sessions](sessions.md#new-session) |
| R22 | Reflect works on every session. | [Status bar](status-bar.md#ask-and-reflect) |
| R23 | Project roots stand out (bold, larger) while scrolling. | [Sidebar](sidebar.md#projects-and-sessions) |
| R24 | The sidebar's footer is as tall as the status bar and lines up with it. | [Sidebar](sidebar.md#footer) |
| R25 | Projects can be reordered, and the order is remembered. | [Sidebar](sidebar.md#ordering) |
| R26 | Clicking in the tree is fast, with many sessions open; statuses are cached. | [Sidebar](sidebar.md#speed) |
| R27 | Go to finds a session by its PR or ticket number. | [Sessions](sessions.md#go-to) |
| R28 | Ctrl+click on `Update(path)` in a terminal opens the file at the line that changed. | [Links](links.md#open-a-file-at-the-changed-line) |
| R29 | The mouse's back and forward buttons walk the sessions shown, anywhere in the window. | [Sessions](sessions.md#back-and-forward) |
| R30 | Sessions are reordered by dragging, with one order for PINNED and one per project. | [Sidebar](sidebar.md#ordering) |
| R31 | A row is dragged by a grip at its left edge: a project's triangle or a `≡` on a hovered session. | [Sidebar](sidebar.md#ordering) |
| R32 | Clicking the session in the status bar copies its current name, also right after a rename. | [Status bar](status-bar.md#the-shown-session) |
| R33 | A new worktree never fails on a number whose branch was left behind. | [Sessions](sessions.md#new-session) |
| R34 | An `×` clears the session filter. | [Sidebar](sidebar.md#filter) |
| R35 | Escape clears the session filter too. | [Sidebar](sidebar.md#filter) |
| R36 | An Orchestrator session runs in the knowledge base and keeps track of the other sessions over SendMessage and dev10x bus (or proposes installing it); a separate settings card sets the knowledge base folder, and with none, proposes Obsidian and a vault on a cloud drive. | [Orchestrator](orchestrator.md) |
| R37 | The Orchestrator is always above PINNED. | [Sidebar](sidebar.md#the-orchestrator-row) |
| R38 | PINNED and PROJECTS keep their headers in place, scroll apart and share the height; either can be given more room. | [Sidebar](sidebar.md#pinned-and-projects) |
| R39 | Every requirement is documented in `docs/`, with how it should work. | [Docs](README.md) |
| R40 | The Orchestrator's session is named `orchestrator`, unique on the machine, and others may call it by the short nickname "DJ". | [Orchestrator](orchestrator.md#orchestrator) |
| R41 | A list with more rows below shows a bar under it (`── ▼ N more ──`), so it is clear there is more without an always-shown scrollbar covering the list. | [Sidebar](sidebar.md#more-above-and-below) |
| R42 | The mouse wheel scrolls PINNED. | [Sidebar](sidebar.md#pinned-and-projects) |
| R43 | A scrolled list shows a bar over it too (`── ▲ N more ──`), for the rows above. | [Sidebar](sidebar.md#more-above-and-below) |
| R44 | The "more" bars are snapped over the list's edges, not added to the panel, so the list never jerks when one shows or hides. | [Sidebar](sidebar.md#more-above-and-below) |
| R45 | Gemini CLI sessions show in the tree with their status, like Claude sessions. | [Sessions](sessions.md#gemini-cli) |
| R46 | A new session can start Gemini CLI, offering Gemini's own commands instead of Claude skills. | [Sessions](sessions.md#gemini-cli) |
| R47 | A Gemini CLI session comes back after a reboot. | [Sessions](sessions.md#gemini-cli) |
| R48 | A board shows every session as a card in kanban columns: needs you, working, in review, ready to merge, idle. | [Board](board.md) |
| R49 | A board card shows what the session is doing, as Overwatch's overview does: its question, task progress and last paragraph. | [Board](board.md#cards) |
| R50 | A desk daemon of its own is the mod's backend: it talks to herdr-core and `gh`, keeps what it learns in a local SQLite database and pushes changes to the mod. | [Daemon](daemon.md) |
| R51 | The board doesn't reload on every use: it shows what the database holds at once, then asks for fresh data. | [Board](board.md#where-the-data-comes-from) |
| R52 | Changes travel as domain events: handlers save them to the database and update the views; a request for fresh data is a command. | [Daemon](daemon.md#events-and-commands) |
| R53 | Changes are pushed over a WebSocket, not polled; with no daemon, the mod reads directly as before and says so. | [Daemon](daemon.md#how-the-mod-talks-to-it) |
| R54 | A finished turn or a push in a session refreshes that folder's PR at once. | [Daemon](daemon.md#what-it-watches) |
| R55 | The daemon starts with the computer (systemd) and, without that, the mod starts it. | [Daemon](daemon.md#starting-it) |
| R56 | The window stays fast with many spaces open: one sidebar does the background work, `▦ Board` reuses the open board, and a board off screen does nothing. | [Sidebar](sidebar.md#speed), [Board](board.md#opening-it) |
| R57 | Go to also finds a tab by the name of the session running in it. | [Sessions](sessions.md#go-to) |
| R58 | A History tab beside the Board lists closed sessions, including ones suspended by accident with Ctrl+Z, and brings each one back. | [History](history.md), [Daemon](daemon.md#what-it-watches) |
| R59 | Colleagues can fork the desk, install it with one script, and work on it in a dev mode that puts every saved change in the window at once; releases are versioned. | [README](../README.md#make-it-yours-fork-and-dev-mode) |
| R60 | The desk has no theme of its own: it shows the person's Herdr theme, light or dark, such as the one Omarchy keeps in step with the desktop. | [Look](look.md) |

One-off requests (moving running sessions from Herdr to the Herdr app, renaming
sessions after their branch) changed the person's sessions, not the desk, and
have no behavior to document.
