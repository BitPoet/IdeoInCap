#!/usr/bin/env sh

set -u

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found."
  echo "Install Node.js 20 or newer, then run this script again."
  exit 1
fi

URL="http://127.0.0.1:4173"

open_browser() {
  sleep 1

  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1
  elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1
  else
    echo "Open $URL in your browser."
  fi
}

open_browser &

echo "Starting IdeoInCap..."
echo "Press Ctrl+C to stop the server."
echo

exec node server.js
