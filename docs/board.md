# Board

The board shows every session as a card in kanban columns, so you can see at a
glance what needs you and what is close to done.

## Opening it

- `▦ Board` in the sidebar header opens it as a tab named "Board" in the shown
  space. If a Board tab is already open, the button shows that tab.
- A click on a card shows that session's space and tab.

## Columns

A card sits in the first column it matches:

1. **NEEDS YOU:** the agent waits for you, whatever its PR says.
2. **WORKING:** the agent is working.
3. **READY TO MERGE:** an open PR with every check passed, no conflict, and no
   requested changes or required review left.
4. **IN REVIEW:** any other open PR.
5. **IDLE:** no open PR. A merged or closed PR says so on the card.

Each column's header shows how many cards it holds. Cards are sorted by their
last change, the newest first.

## Cards

- The status mark, the session's name and how long since it last changed.
- The project, the ticket and the PR number.
- What stands between the PR and its merge, as high-contrast badges: `CI ✗ N`,
  `conflict`, `changes requested`, `awaiting review`, `CI … N` (running).
- For a Claude session, taken from its transcript as Overwatch's overview does:
  - the question it asks, when it needs you;
  - tasks done of all (`3/7`), the task in progress and a bar of steps;
  - its last paragraph, cut at 220 characters.
- Transcripts are read every 15 seconds, and again only when one grew.

## Not tried by hand

- Everything on this page: the board was checked only with `herdr-app check`,
  never opened while it was written.
