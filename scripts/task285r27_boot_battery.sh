#!/usr/bin/env bash
# Task 285 r27 boot battery — the TILT ENGINE rewrite release (user: "Gyro-
# scope is not working fix it and also make 3D tilt can rotate upto 360
# degree smoothly for all settings and sections. At last optimize and
# polish."). Boots the real server once (file SQLite) and verifies END TO END:
#   ① served configure.js/css are the r27 bytes (busters v=238/v=187): the
#     __phxGyro permission bus present, the old one-shot lockout + ±9°/0.26
#     mappings GONE, the CSS transform-transition war removed
#   ② real browser (Playwright): the r27 tilt probe — bus, full-range pointer
#     sweep, calibrated gyro whole-pane lean, settle-to-rest, CSS contract —
#     plus the r26 surface (Themes removals, spacing, Recent changes card)
#   ③ /api/activity live route shapes against the REAL store
#   ④ pure batteries: task285r27_unit + task285r26_unit + task285r25_unit +
#     task100/141/143/124u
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
rm -rf /tmp/r27_battery; mkdir -p /tmp/r27_battery
DATABASE_URL="file:///tmp/r27_battery/main.db" PORT=$PORT SECRET_KEY=r27-boot-battery PHOENIX_SOURCE_MONITOR=1 node src/index.js > /tmp/r27_battery/server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "server up on :$PORT" "$UP"
B="http://127.0.0.1:$PORT"

echo "══ ① served bytes are the r28 release (r27 battery re-pinned to CURRENT) ══"
HTML=$(curl -s "$B/configure")
ck "configure html: js buster v=239" "$(has "$HTML" 'configure\.js\?v=239')"
ck "configure html: css buster v=188" "$(has "$HTML" 'configure\.css\?v=188')"
CJS=$(curl -s "$B/public/configure.js?v=239")
ck "served js: __phxGyro permission bus present" "$(has "$CJS" 'want: false, granted: null, state: null')"
ck "served js: bus retries after retryable failure (1.5s throttle)" "$(has "$CJS" 'Date\.now\(\) - G\.lastTry < 1500')"
ck "served js: old one-shot lockout gone" "$(not_has "$CJS" '__phxGyroAsked')"
ck "served js: range-scaled pointer mapping (px * deg)" "$(has "$CJS" 'ptrTarget\.ry = px \* deg;')"
ck "served js: range-scaled gyro mapping (dG * factor)" "$(has "$CJS" 'Math\.max\(-amp, Math\.min\(amp, dG \* factor\)\)')"
ck "served js: old ±9 pointer cap gone" "$(not_has "$CJS" 'px \* 9\)\.toFixed\(2\)')"
ck "served js: old 0.26 gyro gain gone" "$(not_has "$CJS" '0\.26\)\.toFixed\(2\)')"
ck "served js: calibrated neutral" "$(has "$CJS" 'the first stable reading is "flat"')"
ck "served js: damped rAF loop" "$(has "$CJS" '1 - Math\.exp\(-dt \* 9 \* spd\)')"
ck "served js: park model (no clearing sleep)" "$(not_has "$CJS" 'else sleep\(\);')"
ck "served js: animation-speed coupling" "$(has "$CJS" 'Number\(look\.animSpd\) \|\| 100\) / 100')"
ck "served js: dial pointer in the toggle desc" "$(has "$CJS" 'Dial the range with Tilt degrees below')"
CSS=$(curl -s "$B/public/configure.css?v=188")
ck "served css: transform transition removed" "$(not_has "$CSS" 'transition: transform \.35s')"
ck "served css: border/background transitions survive" "$(has "$CSS" 'transition: border-color \.3s, background \.4s;')"
ck "served css: r26 .lab rhythm intact" "$(has "$CSS" '\.lab\s*\{')"
ck "served css: r26 section gap rule intact" "$(has "$CSS" '\.content > div > \.section:not\(:first-child\) \{ margin-top: 16px; \}')"

echo "══ ② real browser: r27 tilt probe ══"
PLAYWRIGHT_OUT=$(BASE=$B node scripts/task285r27_ui_probe.mjs 2>&1)
echo "$PLAYWRIGHT_OUT" | tail -24
ck "ui probe: bus + full-range pointer + calibrated gyro + rest" "$(has "$PLAYWRIGHT_OUT" 'R27 UI PROBE: ALL PASS')"

echo "══ ③ /api/activity live route against the real store ══"
S=$(curl -s -X POST "$B/api/activity/not-a-uuid" -H 'Content-Type: application/json' -d '{"password":"x"}')
ck "400 on malformed uuid" "$(has "$S" 'Invalid UUID format')"
S=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/activity/$UUID_OK" -H 'Content-Type: application/json' -d '{}')
ck "400 on missing password" "$([ "$S" = "400" ] && echo 1 || echo 0)"
SAVE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' \
  -d '{"config":{"source_castle":"on","res_1080":"on"},"password":"r27-pass-123"}')
ck "account created via /api/config/save" "$(has "$SAVE" '"success":true')"
ACC_UUID=$(echo "$SAVE" | sed -n 's/.*"userUUID":"\([^"]*\)".*/\1/p')
ck "save returns the minted uuid" "$([ ${#ACC_UUID} = 36 ] && echo 1 || echo 0)"
NOACCT="c26a5c7e-0000-4c22-9d55-1f2e3d4c5b6a"
S=$(curl -s -X POST "$B/api/activity/$NOACCT" -H 'Content-Type: application/json' -d '{"password":"whatever","push":[]}')
ck "401 on unknown (untrusted) uuid" "$(has "$S" 'Invalid UUID or password')"
S=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' \
  -d '{"password":"r27-pass-123","push":[{"m":"Enabled Castle","t":1710000000000},{"m":"Timeout: 30s","t":1710000001000}]}')
ck "sync 200 with merged entries" "$(has "$S" '"entries":\[')"
ck "pushed settings row present" "$(has "$S" 'Enabled Castle')"
S2=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' -d '{"password":"r27-pass-123","push":[{"m":"Enabled Castle","t":1710000000000}]}')
ck "re-push stored nothing new (idempotent)" "$(has "$S2" '"stored":0')"

echo "══ ④ pure batteries ══"
for t in task285r27_unit task285r26_unit task285r25_unit task100_unit task141_unit task143_unit; do
  if node "scripts/$t.mjs" > "/tmp/r27_battery/$t.out" 2>&1; then ck "$t green" 1; else ck "$t green" 0; tail -5 "/tmp/r27_battery/$t.out"; fi
done
if node scripts/task124_unit.cjs > /tmp/r27_battery/task124u.out 2>&1; then ck "task124_unit green" 1; else ck "task124_unit green" 0; tail -5 /tmp/r27_battery/task124u.out; fi

echo "══ ⑤ live-API registry suites ══"
if BASE=$B node scripts/task110_config_sync.mjs > /tmp/r27_battery/t110.out 2>&1; then ck "task110_config_sync green" 1; else ck "task110_config_sync green" 0; tail -5 /tmp/r27_battery/t110.out; fi
if node scripts/task124_e2e_sync.mjs > /tmp/r27_battery/t124e.out 2>&1; then ck "task124_e2e_sync green (self-hosted)" 1; else ck "task124_e2e_sync green (self-hosted)" 0; tail -5 /tmp/r27_battery/t124e.out; fi

echo ""
echo "══ R27 BOOT BATTERY: $pass pass / $fail fail ══"
[ "$fail" = "0" ] || exit 1
