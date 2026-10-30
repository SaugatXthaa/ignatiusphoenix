#!/usr/bin/env bash
# Task 397/400 — run the full local verification battery (v1.9.195):
# egress-closure re-proof + every suite pinned in Tasks 390-400.
set -u
cd /home/z/my-project/phoenix-analysis

LOG=/home/z/my-project/scripts/task397_battery.log
: > "$LOG"

echo "== pkill old instances =="
pkill -f "node src/index.js" 2>/dev/null; sleep 1

echo "== boot :7163 =="
PORT=7163 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
UP=0
for i in $(seq 1 40); do
  if curl -s --max-time 2 http://127.0.0.1:7163/health | grep -q '"status":"ok"'; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then echo "SERVER FAILED TO BOOT"; tail -30 "$LOG"; kill $SRV 2>/dev/null; exit 1; fi
echo "server up (pid $SRV): $(curl -s http://127.0.0.1:7163/health | head -c 120)"

SUITES=(
  task400_activity_panel_unit.mjs
  task398_account_protection_unit.mjs
  task396_hunt_unit.mjs
  task393_consent_unit.mjs
  task394_egress_closure_unit.mjs
  task394_cf_hardening_unit.mjs
  task100_unit.mjs
  task124_unit.mjs
  task141_unit.mjs
  task143_unit.mjs
  task382_sanitize_unit.mjs
  task388_reorder_and_hunt.mjs
  task390_unit.mjs
)

PASS=0; FAIL=0; FAILED=()
for s in "${SUITES[@]}"; do
  echo ""
  echo "=== $s ==="
  OUT=$(timeout 300 node "scripts/$s" 2>&1)
  RC=$?
  # summary line: last line usually has N/M; also grep common pass markers
  TAILLINE=$(echo "$OUT" | tail -4 | tr '\n' ' | ')
  echo "rc=$RC  tail: $TAILLINE"
  echo "$OUT" | tail -6 >> "$LOG"
  if [ $RC -eq 0 ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED+=("$s"); fi
done

echo ""
echo "==================================="
echo "BATTERY: $PASS passed, $FAIL failed"
if [ $FAIL -gt 0 ]; then printf 'FAILED: %s\n' "${FAILED[@]}"; fi
echo "full tails in $LOG"

kill $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
exit 0
