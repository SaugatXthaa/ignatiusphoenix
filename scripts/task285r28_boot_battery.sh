#!/usr/bin/env bash
# Task 285 r28 boot battery — the MOBILE TILT FIX + TILT DEGREES DIAL release
# (user: "Still mobile tilt is not working and also give 3D tilt degrees
# choose same like volume slider(more tilt or less tilt)"). Boots the real
# server once (file SQLite) and verifies END TO END:
#   ① served configure.js/css are the r28 bytes (busters v=239/v=188): the
#     click-only permission bus (pointerdown ask GONE), the distinct denied/
#     retryable outcomes, the tiltDeg dial (defaults + parse + diff), the
#     motion/orientationabsolute fallbacks, the .tilt-status CSS
#   ② real browser (Playwright): the r28 probe — dial + status row + iOS
#     permission branches + the r27 full-range tilt engine regression
#   ③ /api/activity live route shapes against the REAL store
#   ④ pure batteries: task285r28_unit + task285r27_unit + task285r26_unit +
#     task285r25_unit + task100/141/143/124u
#   ⑤ live-API registry suites: task110_config_sync, task124_e2e_sync
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail).
set -u
cd "$(dirname "$0")/.."
PORT=$((7100 + RANDOM % 90))
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
UUID_OK="b26d0797-4831-4b28-b667-0f63702da120"

echo "══ boot: file DB + source monitor ON ══"
rm -rf /tmp/r28_battery; mkdir -p /tmp/r28_battery
DATABASE_URL="file:///tmp/r28_battery/main.db" PORT=$PORT SECRET_KEY=r28-boot-battery PHOENIX_SOURCE_MONITOR=1 node src/index.js > /tmp/r28_battery/server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "server up on :$PORT" "$UP"
B="http://127.0.0.1:$PORT"

echo "══ ① served bytes are the r28 release ══"
HTML=$(curl -s "$B/configure")
ck "configure html: js buster v=239" "$(has "$HTML" 'configure\.js\?v=239')"
ck "configure html: css buster v=188" "$(has "$HTML" 'configure\.css\?v=188')"
CJS=$(curl -s "$B/public/configure.js?v=239")
ck "served js: r28 bus state model (granted+state+seen/src)" "$(has "$CJS" 'want: false, granted: null, state: null, lastTry: 0, asks: 0,')"
ck "served js: ask fires from CLICK only" "$(has "$CJS" 'addEventListener\("click", \(\) => gyroAsk\(false\), \{ capture: true, passive: true \}\)')"
ck "served js: pointerdown ask is GONE (the field killer)" "$(not_has "$CJS" 'addEventListener\("pointerdown"')"
ck "served js: denied is sticky" "$(has "$CJS" 'if \(!force && G\.granted === "denied"\) return;')"
ck "served js: retryable failures throttle at 1.5s" "$(has "$CJS" 'G\.granted == null && Date\.now\(\) - G\.lastTry < 1500')"
ck "served js: forced ask resets the throttle" "$(has "$CJS" 'if \(force\) \{ window\.__phxGyro\.lastTry = 0; \}')"
ck "served js: deviceorientationabsolute listener" "$(has "$CJS" 'addEventListener\("deviceorientationabsolute", onOrientAbs')"
ck "served js: devicemotion fallback (1.2s grace)" "$(has "$CJS" 'motionTimer = window\.setTimeout')"
ck "served js: sensor liveness markers" "$(has "$CJS" 'G\.seen = Date\.now\(\); G\.src = src;')"
ck "served js: tiltDeg dial default 360" "$(has "$CJS" 'tiltDeg: 360, \/\/ r28')"
ck "served js: parse clamp 0–360 step 5" "$(has "$CJS" 'out\.tiltDeg = Math\.max\(0, Math\.min\(360, Math\.round\(out\.tiltDeg \/ 5\) \* 5\)\)')"
ck "served js: range-scaled gyro mapping" "$(has "$CJS" 'Math\.max\(-amp, Math\.min\(amp, dG \* factor\)\)')"
ck "served js: range-scaled pointer mapping" "$(has "$CJS" 'ptrTarget\.ry = px \* deg;')"
ck "served js: Tilt degrees slider row (0–360 step 5)" "$(has "$CJS" 'label: "Tilt degrees", value: look\.tiltDeg, min: 0, max: 360, step: 5')"
ck "served js: TiltStatusRow component" "$(has "$CJS" 'function TiltStatusRow')"
ck "served js: Allow-motion-access button" "$(has "$CJS" '\"Allow motion access\"')"
ck "served js: denied recovery steps" "$(has "$CJS" 'Motion access was denied for this site')"
ck "served js: damped rAF loop (r27 anchor)" "$(has "$CJS" '1 - Math\.exp\(-dt \* 9 \* spd\)')"
ck "served js: calibrated neutral (r27 anchor)" "$(has "$CJS" 'the first stable reading is "flat"')"
CSS=$(curl -s "$B/public/configure.css?v=188")
ck "served css: .tilt-status row styles" "$(has "$CSS" '\.tilt-status \{ display: flex; align-items: center; gap: 8px;')"
ck "served css: transform transition still absent" "$(not_has "$CSS" 'transition: transform \.35s')"
ck "served css: r26 .lab rhythm intact" "$(has "$CSS" '\.lab\s*\{')"
ck "served css: r26 section gap rule intact" "$(has "$CSS" '\.content > div > \.section:not\(:first-child\) \{ margin-top: 16px; \}')"

echo "══ ② real browser: r28 probe ══"
PLAYWRIGHT_OUT=$(BASE=$B node scripts/task285r28_ui_probe.mjs 2>&1)
echo "$PLAYWRIGHT_OUT" | tail -30
ck "ui probe: dial + status row + iOS branches + tilt regression" "$(has "$PLAYWRIGHT_OUT" 'R28 UI PROBE: ALL PASS')"

echo "══ ③ /api/activity live route against the real store ══"
S=$(curl -s -X POST "$B/api/activity/not-a-uuid" -H 'Content-Type: application/json' -d '{"password":"x"}')
ck "400 on malformed uuid" "$(has "$S" 'Invalid UUID format')"
S=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/activity/$UUID_OK" -H 'Content-Type: application/json' -d '{}')
ck "400 on missing password" "$([ "$S" = "400" ] && echo 1 || echo 0)"
SAVE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' \
  -d '{"config":{"source_castle":"on","res_1080":"on"},"password":"r28-pass-123"}')
ck "account created via /api/config/save" "$(has "$SAVE" '"success":true')"
ACC_UUID=$(echo "$SAVE" | sed -n 's/.*"userUUID":"\([^"]*\)".*/\1/p')
ck "save returns the minted uuid" "$([ ${#ACC_UUID} = 36 ] && echo 1 || echo 0)"
NOACCT="c26a5c7e-0000-4c22-9d55-1f2e3d4c5b6a"
S=$(curl -s -X POST "$B/api/activity/$NOACCT" -H 'Content-Type: application/json' -d '{"password":"whatever","push":[]}')
ck "401 on unknown (untrusted) uuid" "$(has "$S" 'Invalid UUID or password')"
S=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' \
  -d '{"password":"r28-pass-123","push":[{"m":"Enabled Castle","t":1710000000000},{"m":"Tilt degrees: 90°","t":1710000001000}]}')
ck "sync 200 with merged entries" "$(has "$S" '"entries":\[')"
ck "pushed settings row present" "$(has "$S" 'Enabled Castle')"
S2=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' -d '{"password":"r28-pass-123","push":[{"m":"Enabled Castle","t":1710000000000}]}')
ck "re-push stored nothing new (idempotent)" "$(has "$S2" '"stored":0')"

echo "══ ④ pure batteries ══"
for t in task285r28_unit task285r27_unit task285r26_unit task285r25_unit task100_unit task141_unit task143_unit; do
  if node "scripts/$t.mjs" > "/tmp/r28_battery/$t.out" 2>&1; then ck "$t green" 1; else ck "$t green" 0; tail -5 "/tmp/r28_battery/$t.out"; fi
done
if node scripts/task124_unit.cjs > /tmp/r28_battery/task124u.out 2>&1; then ck "task124_unit green" 1; else ck "task124_unit green" 0; tail -5 /tmp/r28_battery/task124u.out; fi

echo "══ ⑤ live-API registry suites ══"
if BASE=$B node scripts/task110_config_sync.mjs > /tmp/r28_battery/t110.out 2>&1; then ck "task110_config_sync green" 1; else ck "task110_config_sync green" 0; tail -5 /tmp/r28_battery/t110.out; fi
if node scripts/task124_e2e_sync.mjs > /tmp/r28_battery/t124e.out 2>&1; then ck "task124_e2e_sync green (self-hosted)" 1; else ck "task124_e2e_sync green (self-hosted)" 0; tail -5 /tmp/r28_battery/t124e.out; fi

echo ""
echo "══ R28 BOOT BATTERY: $pass pass / $fail fail ══"
[ "$fail" = "0" ] || exit 1
