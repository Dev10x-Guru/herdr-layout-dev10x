# Dev10x desk documentation

What the Dev10x desk must do, and how each part should behave. These docs speak
from the person's side: what you see, what a click does, what is remembered.
How to build it lives in [`dev10x/RECIPE.md`](../dev10x/RECIPE.md).

## Pages

- [Requirements](requirements.md): every request made for the desk, numbered,
  with the page that describes it.
- [Sidebar](sidebar.md): the Orchestrator row, PINNED, PROJECTS, the filter,
  rows, ordering and clicks.
- [Board](board.md): every session as a card in kanban columns.
- [History](history.md): closed and suspended sessions, and bringing them back.
- [Desk daemon](daemon.md): the backend that watches herdr-core, PRs and
  transcripts, keeps them in SQLite and pushes changes to the mod.
- [Status bar](status-bar.md): the powerline, its buttons, links, previews and
  quota.
- [Sessions](sessions.md): names, new sessions, Go to, history, keys,
  coming back after a reboot, and Gemini CLI.
- [Orchestrator and Dev10x settings](orchestrator.md): the session that keeps
  track of the others, and where its knowledge base is set.
- [Links](links.md): ticket rules, preview sites and opening a file at the
  changed line.
- [Look](look.md): where the colors come from, and following Omarchy's theme.

## Keeping these docs current

- A new request gets the next `R` number in [requirements.md](requirements.md)
  and a description on the page for its area, in the same commit as the code.
- A request that replaces an older one marks the older one "Replaced by Rn"
  instead of deleting it, so the history of decisions stays readable.
- A behavior that was not tried by hand says so in its page's "Not tried by
  hand" list until someone tries it.
- Use American English and no private names: this repository is public.
