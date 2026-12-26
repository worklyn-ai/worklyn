#!/bin/sh
# Opens an installed Worklyn like a person does and checks it works, on a screen nobody sees:
#   sh apps/desktop/linux/test.sh <program>        (needs xvfb, dbus and curl)
set -eu
program=$1
dir=$(mktemp -d)
export WORKLYN_DESKTOP_DIR="$dir/app" WORKLYN_DATA_DIR="$dir/data" WORKLYN_PORT="${WORKLYN_PORT:-5797}"
mkdir -p "$WORKLYN_DESKTOP_DIR"
echo '{ "mode": "here", "own": true }' > "$WORKLYN_DESKTOP_DIR/settings.json"
stop() { "$program" --quit >/dev/null 2>&1 || true; }
trap 'stop; sleep 2; rm -rf "$dir"' EXIT
health="http://127.0.0.1:$WORKLYN_PORT/api/health"

"$program" > "$dir/out.log" 2>&1 &
app=$!
for i in $(seq 1 60); do curl -sf "$health" | grep -q '"status":"ok"' && break; sleep 1; done
curl -sf "$health" || { cat "$dir/out.log" "$dir/app/logs/server.log"; exit 1; }
echo
sleep 4
kill -0 "$app"
# The window's own process for pages, in its sandbox.
ps -eo args | grep -- '--type=renderer' | grep -v grep | grep -q worklyn-desktop
if ps -eo args | grep worklyn-desktop | grep -q -- '--no-sandbox'; then echo "No sandbox"; exit 1; fi

# Quit from outside: it stops its server cleanly and leaves nothing running.
"$program" --quit
for i in $(seq 1 30); do kill -0 "$app" 2>/dev/null || break; sleep 1; done
if kill -0 "$app" 2>/dev/null || curl -sf "$health"; then echo "Still running"; exit 1; fi
echo "$program works"
