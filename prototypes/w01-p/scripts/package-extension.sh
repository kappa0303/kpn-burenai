#!/usr/bin/env bash
set -euo pipefail
project=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
output=${1:-"$project/dist/w01-p-extension-0.5.1.zip"}
mkdir -p -- "$(dirname -- "$output")"
output="$(cd -- "$(dirname -- "$output")" && pwd)/$(basename -- "$output")"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
(
  cd -- "$project/extension"
  zip -X -q "$stage/extension.zip" manifest.json captions.js meet-dom.js capture.js popup.html popup.js \
    background.js synthetic-capture.js synthetic.html synthetic.js
)
unzip -tq "$stage/extension.zip"
python3 - "$stage/extension.zip" <<'PYVERIFY'
import json
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as archive:
    files = {
        "manifest.json", "captions.js", "meet-dom.js", "capture.js", "popup.html", "popup.js",
        "background.js", "synthetic-capture.js", "synthetic.html", "synthetic.js",
    }
    assert set(archive.namelist()) == files and len(archive.namelist()) == len(files)
    manifest = json.loads(archive.read("manifest.json"))
    assert manifest["manifest_version"] == 3 and manifest["version"] == "0.5.1"
    assert manifest["action"]["default_popup"] == "popup.html"
    assert manifest["background"] == {"service_worker": "background.js", "type": "module"}
    assert manifest["permissions"] == ["activeTab", "scripting"]
    assert manifest["host_permissions"] == ["http://127.0.0.1/*", "https://kpn-burenai.web.app/*"]
    assert "externally_connectable" not in manifest and "web_accessible_resources" not in manifest
PYVERIFY
mv -- "$stage/extension.zip" "$output"
printf '%s\n' "$output"
