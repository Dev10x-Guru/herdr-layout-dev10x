# Sessions

## Names

- A tab, its tree row, its pane header and Work's title show the Claude
  session's current name. It follows `/rename` and the automatic title.
- A tab running a Claude session is renamed after it, so Herdr's own lists
  (Go to, the palette) show the name, not a number. A name you gave a tab is kept.

## New session

- A git project's `+` opens a field: an issue link, a ticket number or any task.
- Enter makes a worktree `<repo>-N` in `.worktrees/` next to the repo, on a
  branch of the same name from the repo's default base (`origin/develop`, then
  `development`, `trunk`, `main` or `master`), opens a space there and starts the
  chosen agent with `/<skill> <text>`.
- `N` is one past the highest number taken by a worktree folder or by a branch
  left behind after its worktree was removed, so a leftover branch never makes
  it fail.
- Per repo it remembers the agent, the starred skills and the five used last,
  shown as chips. "Find a skill…" searches every installed skill; ☆ stars one.
- Projects outside git keep Herdr's new menu.

## Go to

- The six tabs visited most come first, under FREQUENT. A visit counts half as
  much for each week of age.
- Typing a ticket (`abc-123`) or a PR number (`#2404`) finds the session; each
  row shows them.
- Typing part of a Claude session's name (its `--name` or `/rename`) finds the
  tab that runs it. A row shows the names of its sessions instead of just
  "claude"; a long name is cut short.

## Back and forward

- The tabs shown, in order, are a history like a browser's.
- The mouse's back and forward buttons walk it anywhere in the window, over
  terminals too. One press is one step; closed tabs are skipped.

## Keys

- `alt-n` shows the next waiting session (wrapping); `alt-g` the waiting one.
  They are set in `keys.json`; the Question buttons show their keys.
- Text in Work and Question can be selected and copied.

## Back after a reboot

- A terminal running a Claude session keeps the session's id. After a reboot,
  the first time the desk sees that terminal showing a shell, it types
  `claude --resume <id>` there, one terminal a second.
- A session ended by hand stays ended.

## Gemini CLI

- A tab running Gemini CLI is a session row in the tree, with Gemini's icon.
- Its status comes from the glyph Gemini puts first in the terminal title:
  `✋` needs you, `✦` working, `◇` idle. Gemini shows it with
  `"ui": {"showStatusInTitle": true}` in its settings; without it the row shows
  no status.
- In the new-session field, choosing Gemini lists Gemini's own slash commands
  (personal, the repo's `.gemini/commands` and each extension's) instead of
  Claude skills, and remembers its own starred and recent ones. With no command
  chosen, the text alone is the first message.
- After a reboot, a terminal that ran Gemini gets `gemini --resume latest`, which
  resumes the newest Gemini session of that folder. When several terminals in
  one folder ran Gemini, only one is resumed, since they would all resume the
  same session.
- The Orchestrator stays a Claude Code session.

## Not tried by hand

- Everything in "Gemini CLI": Gemini CLI was not installed where it was written.

- The new-session dialog end to end after the leftover-branch fix.
- The mouse's back and forward buttons over terminals.
