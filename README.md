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
| `dev10x/themes/dev10x.json` | The dark theme: Darcula greys, Solarized accents, kitty's terminal colors |
| `dev10x/mods/dev10x/` | The mod that draws every part of the layout |
| `dev10x/mods/dev10x-goto/` | Go to…, with the tabs you visit most listed first |
| `dev10x/mods/dev10x-new/` | A project's `+`: a new worktree session from an issue link, ticket or task |
| `dev10x/RECIPE.md` | What it shows, how it behaves and how it is built |

What the desk must do, request by request, and how each part should behave is
in [`docs/`](docs/README.md).

## What you get

- **Projects and sessions on the left.** Spaces of one repo, its worktrees
  included, fold into one project. Spaces outside git fold by folder. Whatever
  waits for you sorts on top, with a `◆ N need(s) you` headline.
- **Real Claude Code status.** Herdr can't see a session started in a shell.
  The layout reads `claude agents --json` instead, so each row shows working,
  waiting, idle or done.
- **Current session names.** Tabs, rows, pane headers and the Work panel show
  each Claude session's current name. That is the name from `/rename` or its
  auto title. Herdr's tab name shows only where no session runs.
- **A dock on the right** with Work (branch, ticket, PR checks, tasks), Question
  (answer a waiting session with a click), Files and Changes. Drag the pills to
  reorder them.
- **Sessions come back after a reboot.** Each terminal remembers the Claude
  session it ran. After a reboot, the layout types `claude --resume <id>` in
  that same terminal. It does this only for terminals in this window. A session
  you exited by hand stays exited.
- **Settings at hand.** The cog in the sidebar header opens Herdr's settings,
  where you set the font size and zoom (`Ctrl+,` does the same; `Ctrl+=` and
  `Ctrl+-` zoom).
- Both side panels can be hidden from the tab bar, and Herdr remembers it.

## Install

Copy the layout, theme and mod in. These commands overwrite an older copy of
`dev10x` but nothing else:

```sh
cp dev10x/layouts/dev10x.json ~/.config/herdr-app/layouts/
cp dev10x/themes/dev10x.json ~/.config/herdr-app/themes/
cp -r dev10x/mods/dev10x dev10x/mods/dev10x-goto dev10x/mods/dev10x-new ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/dev10x
herdr-app check ~/.config/herdr-app/mods/dev10x-goto
herdr-app check ~/.config/herdr-app/mods/dev10x-new
herdr-app do layout.switch --name dev10x
```

The desk daemon is the mod's backend ([docs/daemon.md](docs/daemon.md)). It
needs Go 1.26 to build. Build it and start it with your session:

```sh
go -C dev10x/deskd build -o ~/.local/bin/dev10x-deskd .
cp dev10x/deskd/dev10x-deskd.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now dev10x-deskd.service
```

Without the unit, the mod starts the daemon itself in a hidden `hc` terminal.
Without the binary, the mod works as before and reads everything directly.

To have `Ctrl+Shift+K` open the dev10x Go to…, set
`"ctrl-shift-k": "mod.open:dev10x-goto"` in `~/.config/herdr-app/keys.json`.

To update, pull and run the same commands. `ctrl-shift-l` cycles back to your
other layouts. To remove it, delete those five paths.

## What it runs

- Every 5 seconds: `claude agents --json`, plus `hc get` for each pane
  running Claude Code.
- `hc label` keeps each terminal's session id. After a reboot, `hc get` checks
  each other pane once, and `hc send` resumes a lost session.
- `git rev-parse` runs in each space's folder.
- Transcripts under `~/.claude/projects/` are read with `ls`, `head`, `wc`,
  `tail`, `grep` and `sh`.
- `hc keys` answers questions.
- `gh pr view` fetches each session's PR. This is the layout's only network
  call.
- With the desk daemon running, the daemon makes the `gh` calls and reads the
  board's transcripts instead, follows herdr-core's event stream, and keeps its
  data in `~/.config/herdr-app/dev10x/desk.db`. It listens on `127.0.0.1` only.

## Tracking

[#1](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/1) ·
[#4](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/4)
