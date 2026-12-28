#!/bin/sh
# Opens Worklyn.app like a person does and checks it works:
#   sh apps/desktop/mac/test.sh <Worklyn.app> [folder for pictures of the screen]
set -eu
program="$1/Contents/MacOS/Worklyn"
pictures=${2:-}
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
sleep 8
if [ -n "$pictures" ]; then mkdir -p "$pictures" && screencapture -x "$pictures/open.png" || true; fi
kill -0 "$app"
ps -axo args | grep 'Worklyn Helper (Renderer)' | grep -v grep > /dev/null
# The terminal's part loads inside the app.
( cd "$1/Contents/Resources/app" && ELECTRON_RUN_AS_NODE=1 "$program" -e '
  const shell = require("node-pty").spawn("/bin/zsh", ["-c", "echo it-works"], {});
  let said = "";
  shell.onData((d) => (said += d));
  shell.onExit(() => process.exit(said.includes("it-works") ? 0 : 1));' )

"$program" --quit
for i in $(seq 1 30); do kill -0 "$app" 2>/dev/null || break; sleep 1; done
if kill -0 "$app" 2>/dev/null || curl -sf "$health"; then echo "Still running"; exit 1; fi
echo "$1 works"
