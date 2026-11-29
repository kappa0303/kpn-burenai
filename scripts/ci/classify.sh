#!/usr/bin/env bash
set -euo pipefail
# NUL-delimited paths preserve unusual filenames. Only known documentation paths
# can skip tests. Everything else selects all checks.
run=false
while IFS= read -r -d '' file; do
  case "$file" in
    README.md|docs/*.md) ;;
    *) run=true ;;
  esac
done
printf 'core=%s\nemulator=%s\nbrowser=%s\nextension=%s\nrelevant=%s\n' "$run" "$run" "$run" "$run" "$run"
