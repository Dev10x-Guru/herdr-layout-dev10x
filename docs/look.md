# Look

- The desk has no theme of its own. It shows the theme picked in Herdr's
  Settings. With none picked, it shows the one in Herdr's `settings.json`, else
  Herdr's own light or dark theme, to match the system.
- Every panel takes its colors from that theme, so the desk is light on a light
  theme and dark on a dark one, and changes with it at once.
- The status bar keeps the Claude statusline's powerline colors on any theme:
  its cells bring their own background and light text. See
  [Status bar](status-bar.md).
- Updating from v0.1.0 removes the `dev10x` theme it installed. It also clears a
  theme you picked for this layout, so pick it again once after that update.

Not tried by hand: a dark Omarchy theme, and the error texts on any theme.

## On Omarchy

Omarchy writes its current theme to Herdr as `omarchy` and rewrites it each time
you change the desktop's theme. Select it once, with the Herdr window open:

```sh
omarchy-theme-set-herdr-app --activate
```

Herdr keeps one pick for light and one for dark, and the command sets the one
that matches the current theme. To follow Omarchy through both, run it once on a
light theme and once on a dark one.
