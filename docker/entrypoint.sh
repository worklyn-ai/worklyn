#!/bin/sh
# Everything Worklyn keeps lives in /data: its own data, the coding AIs and their sign-ins.
if ! mkdir -p "$HOME" "$WORKLYN_DATA_DIR/projects" 2>/dev/null || ! [ -w "$WORKLYN_DATA_DIR" ]; then
  echo "Worklyn can't write to $WORKLYN_DATA_DIR. Use a named volume (-v worklyn-data:/data)," >&2
  echo "or let user $(id -u) write to the folder you mounted there." >&2
  exit 1
fi
exec "$@"
