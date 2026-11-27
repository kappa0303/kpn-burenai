#!/usr/bin/env bash
set -euo pipefail
project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
output=${1:-"$project/dist/w01-p-extension.zip"}
mkdir -p -- "$(dirname -- "$output")"
output="$(cd -- "$(dirname -- "$output")" && pwd)/$(basename -- "$output")"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
(
  cd -- "$project/extension"
  zip -X -q "$stage/extension.zip" manifest.json captions.js meet-dom.js capture.js popup.html popup.js
)
unzip -tq "$stage/extension.zip"
mv -- "$stage/extension.zip" "$output"
printf '%s\n' "$output"
