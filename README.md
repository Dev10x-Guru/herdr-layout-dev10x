# herdr-layout-dev10x

The Dev10x layout for the [Herdr app](https://herdr.dev): the navigation and
look of the Dev10x Session Overwatch web page (`dev10x overwatch serve`),
around Herdr's own live terminals.

It lives in [`dev10x/`](dev10x/), a folder laid out like
`~/.config/herdr-app`.

## Dev10x desk

The everyday window: projects and their sessions as on the Overwatch page,
live terminals, and a dock with work, question, files and changes. It shows the
real status of Claude Code sessions started in a shell, which Herdr itself
can't see. Both side panels can be hidden, and the dock's panels can be dragged
into another order.

Tracking issues: [#1](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/1),
[#4](https://github.com/Dev10x-Guru/herdr-layout-dev10x/issues/4).

See [dev10x/RECIPE.md](dev10x/RECIPE.md) for what it shows and how it is built.

### Install

Copy the layout, theme and mod in, without overwriting anything of the same
name:

```sh
cp dev10x/layouts/dev10x.json ~/.config/herdr-app/layouts/
cp dev10x/themes/dev10x.json ~/.config/herdr-app/themes/
cp -r dev10x/mods/dev10x ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/dev10x
herdr-app do layout.switch --name dev10x
```

`ctrl-shift-l` cycles back to your other layouts. To remove it, delete those
three.

Every 5 seconds the mod runs `claude agents --json`, and `hc get` for each pane
running Claude Code. It also runs `git rev-parse` in each space's folder, reads
transcripts under `~/.claude/projects/` with `ls`, `head`, `wc`, `tail`, `grep`
and `sh`, answers questions with `hc keys`, and asks `gh pr view` for each
session's PR (its only network call).
