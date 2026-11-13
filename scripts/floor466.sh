#!/bin/bash
# Task 466 post-rebase full floor: remote chain suites + my suites + battery.
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7331 node src/index.js >/tmp/px7331.log 2>&1 &
SRV=$!
for i in $(seq 1 30); do sleep 1; curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break; done
echo "=== health:"; curl -s http://127.0.0.1:7331/health | head -c 130; echo
echo "=== task466_subs_models_unit:"; timeout 120 node scripts/task466_subs_models_unit.mjs 2>&1 | tail -1
echo "=== task426_translation_unit:"; timeout 180 node scripts/task426_translation_unit.mjs 2>&1 | tail -1
echo "=== task448_gotaku_unit:"; timeout 180 node scripts/task448_gotaku_unit.mjs 2>&1 | tail -1
echo "=== task408:"; timeout 120 node scripts/task408_4k_sources_unit.mjs 2>&1 | tail -1
echo "=== task452_vidly:"; timeout 120 node scripts/task452_vidly_unit.mjs 2>&1 | tail -1
echo "=== task455_nekowatch:"; timeout 120 node scripts/task455_nekowatch_unit.mjs 2>&1 | tail -1
echo "=== task459_relay:"; timeout 120 node scripts/task459_nekowatch_relay_unit.mjs 2>&1 | tail -1
echo "=== task462_mdv2:"; timeout 120 node scripts/task462_mdv2_pagecard_unit.mjs 2>&1 | tail -1
echo "=== task462_subs:"; timeout 120 node scripts/task462_subs_unit.mjs 2>&1 | tail -1
echo "=== task463_bulb:"; timeout 120 node scripts/task463_bulb_unit.mjs 2>&1 | tail -1
echo "=== task451_verify_local:"; timeout 240 node scripts/task451_verify_local.mjs 2>&1 | tail -2
echo "=== task426_ui_audit:"; timeout 180 node scripts/task426_ui_audit.mjs 2>&1 | tail -2
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
echo "=== battery:"; timeout 540 bash scripts/task397_battery.sh 2>&1 | tail -4
echo "=== done"
