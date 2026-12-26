#!/bin/sh
# Adds a coding AI to this container and signs in to it:
#
#   docker exec -it worklyn add-ai claude
#
# It is downloaded from its maker when you ask for it, not shipped in the image: not every
# one may be redistributed. It lands in /data with its sign-in, so both survive updates.
set -e

usage() {
  echo "Usage: add-ai <claude|codex|gemini|opencode|copilot>"
  echo "Run it again to update that AI or to sign in with another account."
}

case "${1:-}" in
  claude) name="Claude Code" package=@anthropic-ai/claude-code ;;
  codex) name="Codex" package=@openai/codex ;;
  gemini) name="Gemini CLI" package=@google/gemini-cli ;;
  opencode) name="OpenCode" package=@opencode/cli ;;
  copilot) name="GitHub Copilot CLI" package=@github/copilot ;;
  -h | --help | '') usage; exit 0 ;;
  *) echo "Unknown AI: $1" >&2; usage >&2; exit 1 ;;
esac

echo "Installing $name…"
npm install --global --no-audit --no-fund --loglevel=error "$package@latest"

if ! [ -t 0 ]; then
  echo "$name is installed. To sign in, run this with -it: docker exec -it <container> add-ai $1"
  exit 0
fi

# There is no browser in here: each one shows a link or a code to use in yours.
echo "Sign in to $name:"
case "$1" in
  claude) claude auth login ;;
  codex) codex login --device-auth ;;
  gemini) echo "Choose how to sign in, then type /quit."; NO_BROWSER=true gemini ;;
  opencode) opencode auth login ;;
  copilot) copilot login --device-code ;;
esac

echo
echo "Done. Restart the container so your agents can use it: docker restart <container>"
