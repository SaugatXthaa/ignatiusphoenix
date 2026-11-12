#!/bin/bash
# Task 546 full audit floor — STAGED (the sandbox reaps background processes,
# so each stage boots its own server, runs its suites, and kills it, all
# within one foreground invocation).
#   stage1: card/wire/badge units      stage4: sync + security headers + wiring
#   stage2: consent/account/sources    stage5: sources units
#   stage3: chip/editor E2E            stage6: the 24-suite battery
set -u
cd /home/z/my-project/phoenix-analysis
STAGE="${1:-all}"
RESULTS=/tmp/task546_floor_results.txt
touch "$RESULTS"

boot() { # $1 = port
  pkill -f "node src/index.js" 2>/dev/null; sleep 1
  PORT=$1 nohup node src/index.js >/tmp/px$1.log 2>&1 &
  for i in $(seq 1 40); do
    curl -s --max-time 2 "http://127.0.0.1:$1/health" | grep -q '"status":"ok"' && return 0
    sleep 1
  done
  echo "SERVER FAILED TO BOOT on $1"; tail -20 /tmp/px$1.log; return 1
}
fin() { pkill -f "node src/index.js" 2>/dev/null; sleep 1; }

run() { # name, timeout, cmd...
  local name="$1" tmo="$2"; shift 2
  local out rc
  out=$(timeout "$tmo" "$@" 2>&1); rc=$?
  echo "--- $name: rc=$rc"
  echo "$out" | tail -2
  if [ $rc -eq 0 ]; then echo "$name PASS" >> "$RESULTS"; else echo "$name FAIL" >> "$RESULTS"; fi
}

case "$STAGE" in
stage1)
  boot 7331 || exit 1
  run "task543_formatter_chip_wire_unit" 300 node scripts/task543_formatter_chip_wire_unit.mjs
  run "task124_unit" 300 node scripts/task124_unit.mjs
  run "task100_unit" 300 node scripts/task100_unit.mjs
  run "task515_owner_template" 300 node scripts/task515_owner_template_unit.mjs
  run "task382_sanitize" 300 node scripts/task382_sanitize_unit.mjs
  run "task525_badge_wire" 300 node scripts/task525_badge_wire_unit.mjs
  run "task506_owner_vectors" 300 node scripts/task506_owner_vectors.mjs
  fin ;;
stage2)
  boot 7331 || exit 1
  run "task393_consent" 300 node scripts/task393_consent_unit.mjs
  run "task398_account_protection" 300 node scripts/task398_account_protection_unit.mjs
  run "task408_4k_sources" 300 node scripts/task408_4k_sources_unit.mjs
  run "task461_formatter_e2e" 300 node scripts/task461_formatter_e2e.mjs
  fin ;;
stage3)
  boot 7788 || exit 1
  run "task537_bughunt_e2e" 300 node scripts/task537_bughunt_e2e.mjs
  run "task538_badger_laws_e2e" 300 node scripts/task538_badger_laws_e2e.mjs
  run "task540_switch_anim_row_e2e" 300 node scripts/task540_switch_anim_row_e2e.mjs
  run "task541_bughunt_e2e" 300 node scripts/task541_bughunt_e2e.mjs
  run "task511_surface_probe" 300 node scripts/task511_surface_probe.mjs
  run "task500_deadline_e2e" 300 node scripts/task500_deadline_e2e.mjs
  fin ;;
stage4)
  boot 7331 || exit 1
  run "task451_sync_proof" 300 node scripts/task451_sync_proof.mjs
  run "task451_verify_local" 300 node scripts/task451_verify_local.mjs
  run "task269_wiring_audit" 300 node scripts/task269_wiring_audit.mjs
  fin ;;
stage5)
  boot 7331 || exit 1
  run "task448_gotaku_unit" 300 node scripts/task448_gotaku_unit.mjs
  run "task426_translation_unit" 300 node scripts/task426_translation_unit.mjs
  run "task466_subs_models_unit" 300 node scripts/task466_subs_models_unit.mjs
  run "task452_vidly_unit" 300 node scripts/task452_vidly_unit.mjs
  fin ;;
stage6)
  run "battery(24)" 580 bash scripts/task397_battery.sh
  ;;
*) echo "unknown stage"; exit 1 ;;
esac
echo "=== stage $STAGE done"
