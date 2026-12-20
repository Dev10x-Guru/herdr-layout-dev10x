# Status bar

The bar under the terminals, drawn like the Claude statusline's powerline:
colored cells with light text, each ending in a triangle into the next. The bar
behind them follows the theme.

## Ask and Reflect

- The bar starts with two buttons in one powerline segment.
- **Ask** types "Use AUQ to ask supervisor to make decisions" into the shown
  session; **Reflect** types "Reflect on this session and note lessons learned".
- A press shows `…` while sending, `✓` once the text is in the terminal, and `✗`
  with the reason on hover. A second press while sending does nothing, so the
  text is never typed twice.

## The shown session

- `project › name [ref]` for the session on screen.
- Clicking the project scrolls the tree to it.
- Clicking the session scrolls the tree to its row and copies the name other
  Claude sessions address it by, `name [ref]`, as the Claude statusline shows it.
  "name copied" shows for a moment.
- The copied name is read at the moment of the click, so it is right also just
  after a rename.

## Links

In order: the branch (its tree on GitHub), the ticket, `PR #N`, CI (failing,
running or passed, to the PR's checks), preview sites and the session's own
links. A session adds its own link with
`hc label $HC_TERMINAL_ID dev10x.link.<name>=<url>`. See [Links](links.md).

## Context and quota

- `ctx N%`, `5h N% ↻4h28m` and `7d N% ↻4d22h`: context used, and the plan's
  five-hour and seven-day usage with the time to their reset.
- Dim under 50%, amber from 50%, red from 80%. Quota opens the plan-usage page.
- These come from the Claude statusline, which must save them per session (see
  the recipe). Without that file the bar shows `ctx Nk` from the transcript.

## Not tried by hand

- Copying the session's name right after a rename.
