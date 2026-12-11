#!/bin/sh
# Build one Zone level end to end: search seeds in parallel, keep the first that passes the
# fairness check (tools/zone.js), write it into js/levels.js, and bake it into js/levels-data.js.
# Usage: sh tools/build-level.sh z1-07 [first-seed] [parallel] [maxAttempts]
set -u
cd "$(dirname "$0")/.."
ID=$1; S0=${2:-1}; P=${3:-8}; MAXA=${4:-60}
LOG=${LOG_DIR:-/tmp}/build-$ID.log
: > "$LOG"
pass=""
s=$S0
while [ -z "$pass" ] && [ $s -lt $((S0 + 40)) ]; do
  pids=""
  for k in $(seq 0 $((P - 1))); do
    node tools/zone.js "$ID" $((s + k)) $((s + k)) "$MAXA" >> "$LOG" 2>&1 &
    pids="$pids $!"
  done
  # stop the rest of the batch as soon as one seed passes
  while :; do
    pass=$(grep '"pass":true' "$LOG" | head -1)
    alive=0; for pid in $pids; do kill -0 $pid 2>/dev/null && alive=1; done
    if [ -n "$pass" ] || [ $alive = 0 ]; then break; fi
    sleep 2
  done
  for pid in $pids; do kill $pid 2>/dev/null; done
  wait 2>/dev/null
  s=$((s + P))
done
if [ -z "$pass" ]; then echo "$ID: NO PASS (seeds $S0..$((s - 1)), log $LOG)"; exit 1; fi
seed=$(echo "$pass" | sed 's/.*"seed":\([0-9]*\).*/\1/')
name=$(node -e "require('./js/config.js');require('./js/levels.js');console.log(DL.LEVELS.find(l=>l.id==='$ID').name)")
python3 - "$name" "$seed" <<'EOF'
import re, sys
name, seed = sys.argv[1], sys.argv[2]
p = 'js/levels.js'; s = open(p).read()
s, n = re.subn(r"(\['" + re.escape(name) + r"',\s+)\d+", lambda m: m.group(1) + seed, s, count=1)
assert n == 1, name
open(p, 'w').write(s)
EOF
node tools/bake.js "$ID" | grep -v '^$' | tail -2
echo "$ID ($name): $pass"
