#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SCRIPT_DIR/scripts/build.mjs" ]; then
  [ -d "$SCRIPT_DIR/node_modules" ] || (cd "$SCRIPT_DIR" && npm ci --ignore-scripts) >&2
  if ! node "$SCRIPT_DIR/scripts/build.mjs" --check >/dev/null 2>&1; then
    log=$(node "$SCRIPT_DIR/scripts/build.mjs" 2>&1) || {
      status=$?
      printf '%s\n' "$log" >&2
      exit "$status"
    }
  fi
fi
exec node "$SCRIPT_DIR/bin/arc.mjs" "$@"
