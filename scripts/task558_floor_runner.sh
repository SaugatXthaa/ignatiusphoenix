#!/usr/bin/env bash
# Task 558 floor runner: boots the dev server ONCE and runs the chip-family floors
# that expect a pre-booted :7788 (the documented convention), then kills it.
cd "$(dirname "$0")/.." || exit 1
pkill -f "node src/index.js" 2>/dev/null; sleep 1
mkdir -p /tmp/task558dev
PORT=7788 DATABASE_URL='file:///tmp/task558dev/laws.db' SECRET_KEY='dev558-secret' node src/index.js >/tmp/px7788.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do sleep 1; curl -s --max-time 2 http://127.0.0.1:7788/health | grep -q '"status":"ok"' && break; done
echo "=== health: $(curl -s --max-time 2 http://127.0.0.1:7788/health | head -c 90)"
for SUITE in task568_badge_dirty_laws_e2e task556_badge_ui_laws_e2e task554_confirm_center_e2e task537_bughunt_e2e task538_badger_laws_e2e task539_smooth_switch_e2e task540_switch_anim_row_e2e task541_bughunt_e2e task511_surface_probe task543_formatter_chip_wire_unit task451_verify_local; do
  echo "=== $SUITE:"
  timeout 700 node "scripts/${SUITE}.mjs" 2>&1 | tail -2
done
kill $SRV 2>/dev/null; wait $SRV 2>/dev/null
echo "=== done"
