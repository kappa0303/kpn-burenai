#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
check() {
  local expected="$1"
  shift
  local result
  result=$(printf '%s\0' "$@" | bash scripts/ci/classify.sh)
  for name in core emulator browser extension relevant; do
    if ! grep -qx "$name=$expected" <<< "$result"; then
      printf 'Unexpected classification for %s: %s\n' "$*" "$result" >&2
      exit 1
    fi
  done
}
check false README.md docs/development/windows.md
check true scripts/run-emulator-tests.ts
check true scripts/seed-p1.ts
check true tests/ui/extension.py
check true tests/ui/server.ts
check true .github/workflows/mvp-p0.yml
check true .github/workflows/w01-p.yml
check true package-lock.json
check true apps/api/src/local-config.ts
check true prototypes/w01-p/extension/manifest.json
check true unknown-config.toml
check true docs/unknown-config.json
check true README.md tests/ui/server.ts
printf 'classification tests passed\n'
