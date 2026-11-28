#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname -- "$0")/../.."
backend=${1:?Specify memory or firestore}
shift
case "$backend" in memory|firestore) ;; *) exit 2 ;; esac
work=$(mktemp -d)
pids=()
cleanup() {
  if ((${#pids[@]})); then
    kill "${pids[@]}" 2>/dev/null || true
    for pid in "${pids[@]}"; do wait "$pid" 2>/dev/null || true; done
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
wait_for() {
  for ((second=0; second<180; second++)); do
    if curl --noproxy 127.0.0.1 -s -o /dev/null "$1"; then return; fi
    kill -0 "$2" 2>/dev/null || break
    sleep 1
  done
  return 1
}
if [[ $backend == firestore ]]; then
  node --import tsx scripts/emulators.ts start > "$work/emulator.log" 2>&1 &
  pids+=("$!")
  if ! wait_for http://127.0.0.1:9099/ "$!" || ! wait_for http://127.0.0.1:8180/ "$!"; then
    cat "$work/emulator.log"
    exit 1
  fi
  node --import tsx scripts/emulator-seed-core.ts
  export KPN_UI_PASSWORD
  KPN_UI_PASSWORD=$(node --import tsx --input-type=module -e 'import { syntheticPassword } from "./scripts/seed-p1.ts"; process.stdout.write(syntheticPassword)')
fi
export KPN_UI_STORE=$backend KPN_UI_TELEMETRY="$work/http.jsonl" PYTHONDONTWRITEBYTECODE=1
touch "$KPN_UI_TELEMETRY"
KPN_P5A_SYNTHETIC_EXTENSION=1 node --import tsx tests/ui/server.ts &
export KPN_UI_API_PID=$!
pids+=("$KPN_UI_API_PID")
node node_modules/vite/bin/vite.js apps/web --host 127.0.0.1 --strictPort &
pids+=("$!")
wait_for http://127.0.0.1:8787/api/health "$KPN_UI_API_PID"
wait_for http://127.0.0.1:5173/api/health "$!"
curl --noproxy 127.0.0.1 -fsS http://127.0.0.1:5173/api/health | node -e 'const m=JSON.parse(require("node:fs").readFileSync(0)); if(m.extension!=="synthetic-p5a" || m.ai!=="mock") process.exit(1)'
python tests/ui/extension.py "$@"
