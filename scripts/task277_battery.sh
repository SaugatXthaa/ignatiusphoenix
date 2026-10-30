#!/bin/bash
# Task 277 — regression battery against the subtitle fix.
# Server on :7000 already up (booted once). Results appended to battery log.
cd /home/z/my-project/phoenix-analysis
LOG=/tmp/task277_battery.log
: > $LOG
run() {
  local name="$1"; shift
  echo "=== $name ===" >> $LOG
  if node scripts/task277_load_keys.js "$@" >> $LOG 2>&1; then
    echo "[$name] OK" 
  else
    echo "[$name] FAIL (see log)"
  fi
}
run task100_unit   scripts/task100_unit.mjs
run task124u       scripts/task124_unit.cjs
run task141u       scripts/task141_unit.mjs
run task143u       scripts/task143_unit.mjs
run task249u       scripts/task249_unit.mjs
run task263u       scripts/task263_unit.mjs 2>/dev/null || true
run task99b        scripts/task99b_formatter_matrix.mjs
run task110boot    scripts/task110_boot_verify.mjs
run task124e2e     scripts/task124_e2e_sync.mjs
echo "BATTERY DONE"
