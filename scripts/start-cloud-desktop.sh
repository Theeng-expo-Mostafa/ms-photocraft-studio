#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
STUDIO_PANEL_PORT="${STUDIO_PANEL_PORT:-8787}"
PHOTOCRAFT_CONTROL_PORT="${PHOTOCRAFT_CONTROL_PORT:-7879}"
for port_name in STUDIO_PANEL_PORT PHOTOCRAFT_CONTROL_PORT; do
  port_value="${!port_name}"
  if [[ ! "$port_value" =~ ^[0-9]{1,5}$ ]]; then
    echo "$port_name must be a decimal TCP port from 1 to 65535" >&2
    exit 2
  fi
  port_number=$((10#$port_value))
  if (( port_number < 1 || port_number > 65535 )); then
    echo "$port_name must be a decimal TCP port from 1 to 65535" >&2
    exit 2
  fi
  printf -v "$port_name" '%d' "$port_number"
done
if [[ "$STUDIO_PANEL_PORT" == "$PHOTOCRAFT_CONTROL_PORT" ]]; then
  echo "STUDIO_PANEL_PORT and PHOTOCRAFT_CONTROL_PORT must be different" >&2
  exit 2
fi
: "${DISPLAY:?Run from a Cloud Desktop terminal}"
export STUDIO_PANEL_PORT PHOTOCRAFT_CONTROL_PORT
export PHOTOCRAFT_ROOT="$PWD" CRAFT_FONT_STORE="$PWD/fonts"
export PHOTOCRAFT_CONTROL_TOKEN_FILE="$PWD/PhotoCraftData/control-$PHOTOCRAFT_CONTROL_PORT.token"
editor="${PHOTOCRAFT_DESKTOP:-/workspace/scratch/ms-native/target/debug/photocraft}"
if [[ ! -x "$editor" ]]; then
  echo "MS build unavailable. Starting standard PhotoCraft."
  editor="$PWD/.local-bin/bin/photocraft"
fi
export PHOTOCRAFT_PYTHON="${PHOTOCRAFT_PYTHON:-/workspace/studio-env/bin/python}"
export STUDIO_PANEL_HOST=127.0.0.1 PHOTOCRAFT_MODE=live
node_bin="${NODE_BINARY:-$(command -v node || echo /opt/codex/runtimes/codex-primary-runtime/dependencies/node/bin/node)}"
[[ -x "$node_bin" && -x "$PHOTOCRAFT_PYTHON" && -f studio-panel/dist/server/index.js ]] && command -v cc >/dev/null && command -v curl >/dev/null || {
  echo "Missing Node, Python, panel build, cc, or curl" >&2
  exit 1
}
"$PHOTOCRAFT_PYTHON" - <<'PYTHON'
import os, socket
for name in ("PHOTOCRAFT_CONTROL_PORT", "STUDIO_PANEL_PORT"):
    port = int(os.environ[name])
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", port)) == 0:
            raise SystemExit(f"{name} {port} already in use")
PYTHON
umask 077
mkdir -p PhotoCraftData projects
runtime=$(mktemp -d)
cleanup() {
  if [[ -n "${panel_pid:-}" ]]; then
    kill "$panel_pid" 2>/dev/null || true
    wait "$panel_pid" || true
  fi
  rm -f "$runtime/cloud-x11.so"
  rmdir "$runtime"
}
trap cleanup EXIT
cc -Wall -Werror -shared -fPIC scripts/cloud-x11.c -ldl -o "$runtime/cloud-x11.so"
(cd studio-panel && exec "$node_bin" dist/server/index.js) &
panel_pid=$!
panel_deadline=$((SECONDS + 15))
panel_ready=0
while (( SECONDS < panel_deadline )); do
  if ! kill -0 "$panel_pid" 2>/dev/null; then
    panel_status=0
    wait "$panel_pid" || panel_status=$?
    panel_pid=
    echo "Studio panel exited before becoming healthy (status $panel_status)" >&2
    exit 1
  fi
  if curl --noproxy 127.0.0.1 --connect-timeout 1 --max-time 1 -fs "http://127.0.0.1:$STUDIO_PANEL_PORT/api/health" >/dev/null; then
    panel_ready=1
    break
  fi
  sleep 0.25
done
if (( ! panel_ready )); then
  echo "Studio panel did not become healthy within 15 seconds" >&2
  exit 1
fi
LD_PRELOAD="$runtime/cloud-x11.so${LD_PRELOAD:+:$LD_PRELOAD}" "$editor" --safe-gpu --control "$PHOTOCRAFT_CONTROL_PORT" --control-token-file "$PHOTOCRAFT_CONTROL_TOKEN_FILE" \
  --automation-read-root "$PWD/projects" --automation-read-root "$PWD/assets_library" \
  --automation-read-root "$PWD/fonts" --automation-write-root "$PWD/PhotoCraftData"
