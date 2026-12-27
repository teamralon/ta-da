#!/usr/bin/env bash
# Copy the Apple signing secrets from another app's checkout into fastlane/.env.
# Usage: scripts/setup-secrets.sh [path-to-glasshole]
set -euo pipefail

src="${1:-$HOME/Repos/glasshole}"
cd "$(dirname "$0")/.."
dest="fastlane/.env"
keys="APPLE_ID APPLE_TEAM_ID MATCH_GIT_URL MATCH_PASSWORD APP_STORE_CONNECT_KEY_ID APP_STORE_CONNECT_KEY_ISSUER_ID APP_STORE_CONNECT_KEY_PATH APP_STORE_CONNECT_API_KEY_CONTENT"

[ -e "$dest" ] && { echo "$dest already exists; leaving it alone." >&2; exit 1; }

from=""
for f in "$src/fastlane/.env" "$src/.env"; do [ -f "$f" ] && { from="$f"; break; }; done
[ -n "$from" ] || { echo "No .env in $src or $src/fastlane." >&2; exit 1; }

umask 077
missing=""
for k in $keys; do
  line="$(grep -E "^(export )?$k=" "$from" | tail -n 1 || true)"
  line="${line#export }"
  if [ -n "$line" ]; then
    # A key path relative to the other app would not resolve from here.
    if [ "$k" = APP_STORE_CONNECT_KEY_PATH ]; then
      value="${line#*=}"; value="${value#[\"\']}"; value="${value%[\"\']}"
      case "$value" in
        /*|"~"*|"\$"*|"") ;;
        *) for d in "$src" "$src/fastlane"; do
             [ -f "$d/$value" ] && { line="$k=\"$(cd "$d" && pwd)/$value\""; break; }
           done ;;
      esac
    fi
    printf '%s\n' "$line" >> "$dest"
  elif [ "$k" != APP_STORE_CONNECT_KEY_PATH ] && [ "$k" != APP_STORE_CONNECT_API_KEY_CONTENT ]; then
    missing="$missing $k"
  fi
done
grep -qE '^APP_STORE_CONNECT_(KEY_PATH|API_KEY_CONTENT)=.' "$dest" 2>/dev/null ||
  missing="$missing APP_STORE_CONNECT_KEY_PATH"

echo "Copied signing secrets from $from to $dest."
[ -z "$missing" ] || { echo "Still needed in $dest:$missing" >&2; exit 1; }
