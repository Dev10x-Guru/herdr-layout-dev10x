# herdr-layout-dev10x

The Dev10x layout for the [Herdr app](https://herdr.dev): one everyday window
for working with many Claude Code sessions. It has the navigation and look of
the Dev10x Session Overwatch web page (`dev10x overwatch serve`), around
Herdr's own live terminals.

This repository ships exactly one layout, `dev10x`. Everything it needs lives in
[`dev10x/`](dev10x/), a folder laid out like `~/.config/herdr-app`:

| Path | What it is |
|------|------------|
| `dev10x/layouts/dev10x.json` | The layout: sidebar, tabs and terminals, dock |
| `dev10x/mods/dev10x/` | The mod that draws every part of the layout |
| `dev10x/mods/dev10x-goto/` | Go to…, with the tabs you visit most listed first |
| `dev10x/mods/dev10x-new/` | A project's `+`: a new worktree session from an issue link, ticket or task |
| `dev10x/deskd/` | The desk daemon, the mod's backend (Go) |
| `dev10x/install.sh` | Installs all of it, once or continuously while you edit |
| `dev10x/RECIPE.md` | What it shows, how it behaves and how it is built |

What the desk must do, request by request, and how each part should behave is
in [`docs/`](docs/README.md).

## What you get

- **Projects and sessions on the left.** Spaces of one repo, its worktrees
  included, fold into one project. Spaces outside git fold by folder. Whatever
  waits for you sorts on top, with a `◆ N need(s) you` headline. Star a session
  to pin it above the projects.
- **Real Claude Code status.** Herdr can't see a session started in a shell.
  The layout reads `claude agents --json` instead, so each row shows working,
  waiting, idle or done.
- **Current session names.** Tabs, rows, pane headers and the Work panel show
  each Claude session's current name. That is the name from `/rename` or its
  auto title. Herdr's tab name shows only where no session runs.
- **A dock on the right** with Work (branch, ticket, PR checks, tasks), Question
  (answer a waiting session with a click), Files and Changes. Drag the pills to
  reorder them.
- **Board** (`▦ Board`): every session as a card in kanban columns: needs you,
  working, in review, ready to merge, idle. Each card shows what the session
  is doing.
- **History** (`↺ History`): sessions you closed, or suspended with Ctrl+Z by
  accident, with a button that brings each one back.
- **Go to…** (`Ctrl+Shift+K`): finds a tab by space, tab, ticket, PR number or
  Claude session name, with the tabs you visit most first.
- **Sessions come back after a reboot.** Each terminal remembers the Claude
  session it ran. After a reboot, the layout types `claude --resume <id>` in
  that same terminal. It does this only for terminals in this window. A session
  you exited by hand stays exited.
- **Settings at hand.** The cog in the sidebar header opens Herdr's settings,
  where you set the font size and zoom (`Ctrl+,` does the same; `Ctrl+=` and
  `Ctrl+-` zoom).
- Both side panels can be hidden from the tab bar, and Herdr remembers it.

## What you need

- The [Herdr app](https://herdr.dev) and its terminal server `hc`
  (herdr-core). Tried with herdr-app 0.1.21 and hc 0.1.23 on Linux. macOS was
  not tried.
- [Claude Code](https://claude.com/claude-code). Gemini CLI sessions work too.
- `git`, and [`gh`](https://cli.github.com) signed in, for the PR, CI and
  review details.
- For the desk daemon (optional but faster): Go 1.26 and, on Linux, systemd.

## Install

```sh
git clone https://github.com/Dev10x-Guru/herdr-layout-dev10x.git
cd herdr-layout-dev10x
dev10x/install.sh --daemon
herdr-app do layout.switch --name dev10x
```

`install.sh` copies the layout and the three mods into
`~/.config/herdr-app` (or `$HERDR_APP_HOME`) and runs `herdr-app check` on each
mod. It overwrites an older copy of `dev10x`, and removes the `dev10x` theme
v0.1.0 installed, but touches nothing else. `--daemon` also builds the desk
daemon into `~/.local/bin/dev10x-deskd`.

The desk shows the theme you use in Herdr, light or dark. On Omarchy, see
[Look](docs/look.md#on-omarchy) to follow the desktop's theme.

Start the daemon with your session, once:

```sh
cp dev10x/deskd/dev10x-deskd.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now dev10x-deskd.service
```

Without the unit, the mod starts the daemon itself in a hidden `hc` terminal.
Without the binary, the mod still works, but it reads everything itself and
there is no History.

Keys: add these to `~/.config/herdr-app/keys.json`:

```json
"ctrl-shift-k": "mod.open:dev10x-goto",
"alt-n": "dev10x.next-waiting",
"alt-g": "dev10x.focus-waiting"
```

`Ctrl+Shift+K` opens Go to…, `Alt+N` shows the next session that waits for you,
`Alt+G` the one waiting now. `Ctrl+Shift+L` cycles back to your other layouts.

## Update

```sh
git pull
dev10x/install.sh --daemon
```

The window picks up the new mods at once; there is nothing to restart. Each
release lists what changed: see
[Releases](https://github.com/Dev10x-Guru/herdr-layout-dev10x/releases).

## Make it yours: fork and dev mode

The desk is meant to be forked. Each part is a plain JavaScript file the app
loads as it is, with no build step. This is how the desk is developed:

1. Fork this repository on GitHub and clone your fork.
2. Run it in dev mode and leave it running in a terminal:

   ```sh
   dev10x/install.sh --watch
   ```

   Every file you save in `dev10x/` is copied into `~/.config/herdr-app` within
   a second, and the app reloads that mod in place. You see your change in the
   window right away, with your sessions still running.
3. If a save breaks a mod, the app keeps the last working version.
   `install.sh` prints the error, and so does `herdr-app status`.
4. Changing the daemon (`dev10x/deskd/`): run `go test ./...` there, then
   `dev10x/install.sh --daemon` to build it and restart the unit.

Why copy and not symlink: the app reloads a mod when a file in
`~/.config/herdr-app/mods/<mod>` changes, but it does not follow a symlink
there. An edit seen through a symlink is not picked up until the next start.

Where to start:

| To change | Edit |
|-----------|------|
| Colors | Nothing here: pick a theme in Herdr's Settings |
| Which panels show, and where | `dev10x/layouts/dev10x.json` |
| The sidebar's rows, grouping and order | `dev10x/mods/dev10x/sidebar.js` |
| The Board's columns and cards | `dev10x/mods/dev10x/board.js` |
| The History tab | `dev10x/mods/dev10x/closed.js` |
| The status bar | `dev10x/mods/dev10x/status.js` |
| Ticket and preview links | `dev10x/mods/dev10x/trackers.js` |
| Go to… | `dev10x/mods/dev10x-goto/main.js` |

The app's own guide to layouts, mods and their API is installed with it:
`~/.config/herdr-app/AGENTS.md`, with the `.d.ts` files beside it. The app
rewrites the `.d.ts` copies in each mod folder on start. [`dev10x/RECIPE.md`](dev10x/RECIPE.md)
says how each part of this desk is built and what tripped it up.

Working with Claude Code on your fork works well. The repository's `CLAUDE.md`
asks for each request to be written down in [`docs/requirements.md`](docs/requirements.md)
and its area page, so the docs keep up with the code. Drop that rule in your
fork if you don't want it.

Something worth sharing? Open a pull request here.

## What it runs

- Every 5 seconds, from one sidebar copy: `claude agents --json`, plus `hc get`
  for each pane running Claude Code.
- `hc label` keeps each terminal's session id. After a reboot, `hc get` checks
  each other pane once, and `hc send` resumes a lost session.
- `git rev-parse` runs in each space's folder.
- Transcripts under `~/.claude/projects/` are read with `ls`, `head`, `wc`,
  `tail`, `grep` and `sh`.
- `hc keys` answers questions.
- `gh pr view` fetches each session's PR. This is the layout's only network
  call.
- With the desk daemon running, the daemon makes the `gh` calls and reads the
  board's transcripts instead. It also follows herdr-core's event stream and
  Claude's running-session files in `~/.claude/sessions/`, and keeps its data in
  `~/.config/herdr-app/dev10x/desk.db`. It listens on `127.0.0.1` only.

To remove the desk, delete `~/.config/herdr-app/layouts/dev10x.json`, the three
`dev10x*` mod folders, and the daemon's unit and binary.

## Tracking

[#1](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/1) ·
[#4](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/4)
