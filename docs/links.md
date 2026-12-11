# Links

## Ticket rules

- Ticket IDs in the tree and the status bar are links.
- Rules live in `~/.config/herdr-app/dev10x/trackers.json`, outside the mod:
  `{"trackers": [{"match": "\\b((?:ABC|XYZ)-\\d+)\\b", "url": "https://tracker.example/issue/$1"}]}`.
- Rules are regular expressions tried in order; the first match wins. `url` takes
  `$0`, `$1`… and `{repo}`, the folder's GitHub URL.
- Built in: `GH-N` links to `{repo}/issues/N`.

## Preview sites

- The preview link opens the site deployed for the pull request's head commit:
  each GitHub deployment named `Preview…` with a successful status, one link per
  deployed project. It never opens documentation.
- With one or two sites, each has its own link. With more, the starred site (else
  the first) shows, with a `+N ▾` menu listing them all. In the menu each site can
  be starred (☆/★) and moved up or down; order and stars are kept per project.
- A preview shows only once its deployment has finished building.

## Open a file at the changed line

- Ctrl+click on a file path in a terminal opens it in the editor.
- A path with `:line` opens at that line. A path Claude Code printed as
  `Update(path)` (or Edit, Write, MultiEdit) opens at the first line its diff
  added, else the first it removed.
- The editor comes from `~/.config/herdr-app/dev10x/editor.json`:
  `{"open": ["editor", "{path}"], "open_at_line": ["editor", "--line", "{line}", "{path}"]}`.
  PyCharm is the default.
- Terminals on other machines are left to Herdr.

## Not tried by hand

- Ctrl+click opening the editor at the changed line.
