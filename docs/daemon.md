# Desk daemon

`dev10x-deskd` is the dev10x mod's backend. It does the slow work outside the
window: it follows herdr-core, calls `gh`, reads transcripts, and keeps what it
learns in a SQLite database. The mod shows what the daemon holds and gets every
change pushed to it, so nothing waits on a spawned program.

## What it watches

- **Terminals:** it follows herdr-core's event stream (`events.subscribe`), so a
  terminal's state, status, title, labels and foreground program are known
  within milliseconds. When herdr-core restarts or skips events, the daemon takes
  a fresh snapshot.
- **PRs:** the sidebar tells it which folder and branch each row shows. The
  daemon asks `gh pr view` for each one at most every 30 seconds. A failed call
  keeps the last PR shown: a network error is not "no PR". A refresh asked by
  hand waits at least 5 seconds between calls for the same branch.
- **Transcripts:** the board tells it which transcript each card shows. The
  daemon follows their folders with inotify and reads only what was appended.
- **Claude sessions:** it follows Claude Code's running-session files
  (`~/.claude/sessions/`) with inotify, and looks again whenever a terminal
  changes. A session whose process is stopped is suspended (Ctrl+Z); one whose
  file is gone, or whose process died, has ended. It keeps where each one ran:
  terminal, space, tab and folder. See [History](history.md).
- **Right away:** a finished turn in a terminal, or a `git push` or `gh pr`
  command in a transcript, refreshes that folder's PR at once.
- What no window has asked about for 3 minutes is dropped.

## Events and commands

- Every change is a domain event: `PullRequestRefreshed`, `RecapRead`,
  `TerminalChanged`, `TerminalRemoved`, `TerminalsSynced`,
  `HerdrConnectionChanged`, `SessionChanged`, `SessionForgotten`. Each one is numbered, kept in the database's event log
  (the last 20,000), turned into view changes and sent to every window.
- A window sends commands: `Watch` (what it shows), `Refresh` (everything it
  watches, now), `RefreshPullRequest`, `RefreshRecap`. Each command is answered
  with its result.
- PRs, transcript summaries and Claude sessions are saved, so after a restart the daemon serves
  them at once and refreshes them in the background. Terminals are always taken
  fresh from herdr-core.

## How the mod talks to it

- The daemon listens on `127.0.0.1:47317` only. On start it writes
  `~/.config/herdr-app/dev10x/deskd.json` (readable only by you) with its port and
  a token that changes every start. A window must send that token first.
- A window gets a snapshot of every view, then each change as it happens over a
  WebSocket. When the connection drops, it reconnects and takes a fresh snapshot.
- The board's header says `● live from the desk daemon`, or
  `○ no desk daemon, reading directly` when it falls back to reading transcripts
  itself. The sidebar falls back to its own `gh pr view` calls.
- The database is `~/.config/herdr-app/dev10x/desk.db`.

## Starting it

- With the systemd unit installed, it starts with your session and restarts
  after a crash. See the README's Install section.
- Without the unit, a window that can't reach the daemon twice starts it with
  `hc run` in a hidden terminal named `dev10x-deskd`, which outlives the window.
  With the unit, the window asks systemd to start it instead.
- A second copy sees the port taken and exits, so only one runs.

## Not tried by hand

- The board's live line and Refresh button were checked with `herdr-app check`
  and by counting connected windows, not by looking at the board.
- A reboot with the unit enabled.
