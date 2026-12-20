#!/usr/bin/env bash
# Installs the dev10x layout and mods into the Herdr app and checks them.
#
#   dev10x/install.sh            copy once (also how you update after a git pull)
#   dev10x/install.sh --watch    keep copying while you edit: dev mode
#   dev10x/install.sh --daemon   also build the desk daemon and restart its unit
#
# The app reloads a mod the moment a file in ~/.config/herdr-app/mods/<mod> changes, but
# it does not follow a symlink there, so dev mode copies what you save instead.
set -euo pipefail

src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
dest="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mods=(dev10x dev10x-goto dev10x-new)
watch=0
daemon=0
for arg in "$@"; do
  case "$arg" in
    --watch) watch=1 ;;
    --daemon) daemon=1 ;;
    -h | --help) sed -n '2,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

copy() {
  mkdir -p "$dest/layouts" "$dest/mods"
  cp "$src/layouts/dev10x.json" "$dest/layouts/"
  # v0.1.0 installed a theme of its own; the desk now shows the person's theme.
  rm -f "$dest/themes/dev10x.json"
  for mod in "${mods[@]}"; do
    mkdir -p "$dest/mods/$mod"
    cp -r "$src/mods/$mod/." "$dest/mods/$mod/"
  done
}

# herdr-app check prints graphics warnings on some machines; show its output only when it fails.
check() {
  local failed=0 out
  for mod in "${mods[@]}"; do
    if ! out="$(herdr-app check "$dest/mods/$mod" 2>&1)"; then
      echo "$out" | grep -v -e '^libEGL' -e '^pci id' -e '^$' >&2
      failed=1
    fi
  done
  return "$failed"
}

build_daemon() {
  go -C "$src/deskd" build -o "$HOME/.local/bin/dev10x-deskd" .
  if systemctl --user is-enabled dev10x-deskd.service >/dev/null 2>&1; then
    systemctl --user restart dev10x-deskd.service
  fi
}

install_once() {
  copy
  if check; then
    echo "$(date +%T) installed into $dest"
  else
    echo "$(date +%T) installed, but a check failed (above); the app keeps the last working version" >&2
  fi
}

[ "$daemon" = 1 ] && build_daemon
install_once
[ "$watch" = 1 ] || exit 0

echo "watching $src (Ctrl+C to stop)"
stamp="$(mktemp)"
trap 'rm -f "$stamp"' EXIT
while sleep 1; do
  changed="$(find "$src/layouts" "${mods[@]/#/$src/mods/}" -newer "$stamp" -type f -print -quit)"
  [ -n "$changed" ] || continue
  touch "$stamp"
  install_once
done
