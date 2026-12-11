# Sidebar

The left panel lists every project and the sessions running in it, with what
waits for you on top.

## Header

- "DEV10X DESK", `▦ Board`, `↺ History`, the gear and `+`. `▦ Board` opens the
  [board](board.md), `↺ History` the [closed sessions](history.md). The gear opens
  [Dev10x settings](orchestrator.md#dev10x-settings), which has a "Herdr
  settings…" button; `+` makes a new space.
- The headline says "Nothing waits for you", or `◆ N need you` with "Show only
  these", which hides every session that does not wait.
- "Hide idle and done" hides finished and idle sessions and shows how many it
  would hide.

## Filter

- Typing filters by session name, folder, branch and ticket.
- An `×` at the right of the field shows while it holds text; clicking it
  empties the field and shows every session again.
- Escape in the field does the same. With the field empty, Escape is left to
  the rest of the app.
- The filter lasts until the app reloads.

## The Orchestrator row

- `◎ Orchestrator` is always the first row, above PINNED, and the filter never
  hides it.
- It shows the running Orchestrator's status and its nickname, DJ; clicking it
  shows that session. The Orchestrator is found by its space or by its session
  name `orchestrator`, wherever it was started.
- With no Orchestrator running it says "Start": clicking starts one in the
  knowledge base, or opens Dev10x settings when no knowledge base is set.
- The Orchestrator's session shows only in this row, never in PINNED or under a
  project. See [Orchestrator](orchestrator.md).

## PINNED and PROJECTS

- PINNED (when anything is pinned) and PROJECTS each have a header that stays in
  place; only the rows under it scroll.
- PINNED takes up to eight rows at first, then scrolls on its own.
- PROJECTS' header is the border between them (`⇕`). Dragging it down gives
  PINNED more room; dragging it up gives PROJECTS more. The height is remembered.
- Showing a pinned session scrolls PINNED to it; showing any other scrolls
  PROJECTS.

## More above and below

- When PINNED or PROJECTS has rows below what fits, a bar under it reads
  `── ▼ N more ──`; once it is scrolled down, a bar over it reads
  `── ▲ N more ──`. N is about how many rows are out of view that way.
- They are there instead of a scrollbar that is always shown and covers the
  rows; each goes away at its end of the list. The scrollbar shows only while
  the pointer is over the list.
- The bars float over the list's edge rows instead of taking room, so showing
  or hiding one never moves the rows.
- Clicking a bar scrolls the list about one page that way.

## Projects and sessions

- A project is a repo with its worktrees folded in; outside git, the sessions
  sharing a folder.
- A session is placed by the folder it works in (the Claude session's own
  folder first), so a space can feed several projects.
- Project roots are bold and larger than session rows, so they stand out while
  scrolling. Each project is one band of background; every other band is a
  little lighter.
- A project with one session is one row: the project, then the session's name
  and links.
- Each row has a status mark: `◆` waiting (pulsing), a turning ring working, a
  check done, a hollow ring idle. A project takes its most urgent session's mark.
- A row shows its ticket and `#PR` as links when the name does not already carry
  them. See [Links](links.md).
- "OUTSIDE THIS WINDOW" lists sessions that wait for you but run in no terminal
  here.

## Clicks

- Clicking a session shows its space and tab, and nothing else: no copying.
- Clicking a project shows its main space. Only the triangle folds or unfolds it.
- Hovering a row shows pin (☆/★), and on a project also `↑`, `↓` and `+`.

## Ordering

- A row is dragged by its grip at the left edge: a project's triangle, or the
  `≡` that shows on a hovered session. A click elsewhere on the row only opens it.
- The row under the pointer gets an accent border while dragging.
- Projects keep one order. Hidden projects keep their place.
- Sessions move only within their own list: PINNED has its order, and each
  project has its own. Sessions not placed yet follow, waiting ones first.
- All orders are remembered across restarts.

## Scrolling

- The tree keeps its scroll position while it refreshes.
- Clicking the project or session in the status bar scrolls the tree to that row,
  unfolding the project if needed.

## Footer

- A line with a dot, the time of the last refresh, how many sessions work and how
  many there are. It is as tall as the status bar and lines up with it.

## Speed

- With seventy sessions open, a click shows the session at once; details such as
  the pull request load after.
- Session status is read every five seconds and shared by every part; pull
  requests are cached for a minute (status bar) and five minutes (tree).
- Herdr keeps a sidebar running for every space it has shown. Only one of them
  reads session status, publishes the board and asks for pull requests; the
  others just draw what it shares.

## Not tried by hand

- Dragging PROJECTS' header to resize PINNED.
- Escape clearing the filter.
- Dragging rows by their grip.
- Clicking the "more" bars, and the bars following the mouse wheel.
- The mouse wheel over PINNED (fixed by giving PINNED a definite height).
