#!/usr/bin/env bash
# Run as the signed-in desktop user. Never run Chromium as root.
set -euo pipefail

mode=kiosk
case "${1:-}" in
  '') ;;
  --check) mode=check ;;
  --windowed) mode=windowed ;;
  *) printf 'Usage: %s [--check|--windowed]\n' "$0" >&2; exit 2 ;;
esac
if (( $# > 1 )); then printf 'Too many arguments.\n' >&2; exit 2; fi
if [[ $(id -u) == 0 ]]; then printf 'Use the desktop user, without sudo.\n' >&2; exit 1; fi

config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/neurolinx-kiosk"
profile="${XDG_DATA_HOME:-$HOME/.local/share}/neurolinx-kiosk/chromium"
if [[ -e "$config_dir/disabled" && $mode != windowed ]]; then
  printf 'Neuro Touch kiosk disabled for maintenance.\n'
  exit 0
fi

session=${XDG_SESSION_TYPE:-}
if [[ -z $session ]]; then
  if [[ -n ${WAYLAND_DISPLAY:-} ]]; then session=wayland
  elif [[ -n ${DISPLAY:-} ]]; then session=x11
  fi
fi
platform=()
case "$session" in
  wayland)
    if [[ -z ${WAYLAND_DISPLAY:-} ]] || ! pgrep -u "$(id -u)" -x labwc >/dev/null; then
      printf 'This example requires an active labwc Wayland desktop. See the setup guide.\n' >&2
      exit 1
    fi
    platform=(--ozone-platform=wayland --enable-wayland-ime)
    ;;
  x11)
    if [[ -z ${DISPLAY:-} ]]; then printf 'No active X11 display. Launch from the Pi desktop.\n' >&2; exit 1; fi
    platform=(--ozone-platform=x11)
    ;;
  *) printf 'No supported desktop session. Run --check in a Pi desktop Terminal, not SSH/console.\n' >&2; exit 1 ;;
esac

browser=''
for candidate in chromium chromium-browser; do
  if command -v "$candidate" >/dev/null 2>&1; then browser=$candidate; break; fi
done
if [[ -z $browser ]]; then printf 'Chromium is missing. Install the Raspberry Pi OS desktop browser first.\n' >&2; exit 1; fi
if [[ $mode == check ]]; then
  printf 'Desktop: %s; browser: %s; persistent profile: %s; maintenance marker: %s/disabled\n' "$session" "$browser" "$profile" "$config_dir"
  exit 0
fi
if ! command -v curl >/dev/null 2>&1; then printf 'curl is missing. See the setup guide.\n' >&2; exit 1; fi

umask 077
mkdir -p "$config_dir" "$profile"
chmod 700 "$config_dir" "$profile"

# Readiness only, no authentication or commands. Six attempts take at most ~28s.
# A failed check still opens Chromium, so its offline/TLS error can be recovered.
reachable=false
for attempt in 1 2 3 4 5 6; do
  if curl --head --fail --silent --proto '=https' --connect-timeout 2 --max-time 3 \
      'https://neurolinx.in/neuro-series/' >/dev/null 2>&1; then
    reachable=true
    break
  fi
  if (( attempt < 6 )); then sleep 2; fi
done
if [[ $reachable == false ]]; then printf 'Site not reachable yet; opening Chromium for manual reload after connectivity recovers.\n' >&2; fi

presentation=(--kiosk)
if [[ $mode == windowed ]]; then presentation=(--start-maximized); fi
exec "$browser" "${platform[@]}" "${presentation[@]}" --no-first-run \
  --user-data-dir="$profile" 'https://neurolinx.in/neuro-series/?kiosk=1'
