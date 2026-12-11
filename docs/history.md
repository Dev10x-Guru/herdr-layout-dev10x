# History

The History tab sits beside the Board. It lists Claude sessions that are
closed: suspended by accident with Ctrl+Z, or ended. You can bring each one
back from the list.

## Opening it

- `↺ History` in the sidebar's header, next to `▦ Board`, or the same button on
  the board. It reuses an open History tab in any space. The tab's `▦ Board`
  button goes back to the board.
- A History tab you are not looking at does nothing.

## What it lists

- **SUSPENDED (Ctrl+Z)** first, then **ENDED**, the newest first in each group.
- Each row shows the session's name, the space and tab it ran in, its folder,
  how long ago it closed, and its button.
- The filter matches the name, the folder or the space.
- A session that never got a message is not listed. Claude saves no
  conversation for it, so there is nothing to resume.
- Kept: the last 200 ended sessions of the last 30 days. Only interactive
  sessions are listed: those started by `claude -p` or by an SDK are not.
- A session that runs again leaves the list.

## Bringing one back

- **▶ Bring back** (suspended): sends `fg` to the shell that stopped it and
  shows its tab.
- **↺ Resume** (ended): runs `claude --resume <id>` in its own terminal when that
  terminal still shows a shell, and shows its tab. Otherwise the session opens in
  a new tab of its space, in its folder. When the space is gone too, it opens in
  a new space.
- The button says `restoring…` until the session runs again.

## Where the data comes from

- The desk daemon keeps the history in its database, so it outlives a restart
  of the window or the daemon. See [Desk daemon](daemon.md). Without the daemon
  there is no history, and the tab says so.

## Tried by hand

- On a probe session in a hidden terminal: Ctrl+Z showed it as suspended within
  a second, `fg` brought it back, `/exit` ended it, and
  `claude --resume <id>` in the same terminal made it live again with the same
  id.
- Not tried: the History tab itself and its buttons. The tab was checked with
  `herdr-app check`, not by looking at it or clicking it.
