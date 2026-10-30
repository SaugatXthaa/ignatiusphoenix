#!/usr/bin/env bash
# Task 285 r29 boot battery — the TILT 0-DEFAULT + AXIS-SPLIT + STATUS
# FULL-SIZE + RELOAD-ILLUSION release (user: "Keep 3D tilt to 0 default even
# if users turn it. 3D tilt upto 360 degree is only for right and left, for
# top and bottom only tilt little bit like default from previous. Fix this
# status box to full size. Also fix website keeps reloading while
# configuring settings and options."). Boots the real server once (file
# SQLite) and verifies END TO END:
#   ① served configure.js/css are the r29 bytes (busters v=240/v=189): the
#     0 default + lookV migration, the axis-split mappings (dial drives
#     rotateY only; rotateX capped), the lookDynRef live-value reads +
#     [look.tilt, look.glow]-only deps (no per-step engine rebuild), the
#     full-bleed .status-embed-box CSS + exact-fit effect
#   ② real browser (Playwright): the r28 probe re-pinned to the r29 contract
#     (0 default = flat cards, full-range travel only after dialing, vertical
#     stays a small lean) + the status-tab full-size fit
#   ③ /api/activity live route shapes against the REAL store
#   ④ pure batteries: task285r29_unit + task285r28_unit + task285r27_unit +
#     task285r26_unit + task285r25_unit + task100/141/143/124u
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
rm -rf /tmp/r29_battery; mkdir -p /tmp/r29_battery
DATABASE_URL="file:///tmp/r29_battery/main.db" PORT=$PORT SECRET_KEY=r29-boot-battery PHOENIX_SOURCE_MONITOR=1 node src/index.js > /tmp/r29_battery/server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "server up on :$PORT" "$UP"
B="http://127.0.0.1:$PORT"

echo "══ ① served bytes are the r29 release ══"
HTML=$(curl -s "$B/configure")
ck "configure html: js buster v=240" "$(has "$HTML" 'configure\.js\?v=240')"
ck "configure html: css buster v=189" "$(has "$HTML" 'configure\.css\?v=189')"
CJS=$(curl -s "$B/public/configure.js?v=240")
ck "served js: tiltDeg default 0 (r29 order)" "$(has "$CJS" 'tiltDeg: 0, \/\/ r29')"
ck "served js: lookV schema stamp" "$(has "$CJS" 'lookV: 2,')"
ck "served js: legacy 360→0 migration" "$(has "$CJS" 'if \(legacyLook && out\.tiltDeg === 360\) out\.tiltDeg = 0;')"
ck "served js: TILT_VERTICAL_CAP = 9" "$(has "$CJS" 'const TILT_VERTICAL_CAP = 9;')"
GYRO_SPLIT=$(has "$CJS" 'Math\.max\(-amp, Math\.min\(amp, dG \* hFactor\)\)')$(has "$CJS" 'Math\.max\(-vCap, Math\.min\(vCap, -dB \* vFactor\)\)')
ck "served js: gyro axis split (rotateY dial / rotateX capped)" "$([ "$GYRO_SPLIT" = "11" ] && echo 1 || echo 0)"
VSCALE=$(has "$CJS" 'const vCap = TILT_VERTICAL_CAP \* \(liveDeg \/ 360\);')$(has "$CJS" 'ptrTarget\.rx = -py \* \(vCap \* 2\);')
ck "served js: vertical cap scales with the dial + pointer split (flat at 0)" "$([ "$VSCALE" = "11" ] && echo 1 || echo 0)"
ck "served js: lookDynRef live-value mirror" "$(has "$CJS" 'const lookDynRef = useRef\(look\);')"
ck "served js: engine deps [look.tilt, look.glow] ONLY (no per-step rebuild)" "$(has "$CJS" '\}, \[look\.tilt, look\.glow\]\); // r29')"
ck "served js: animSpd read live" "$(has "$CJS" 'Number\(lookDynRef\.current\.animSpd\)')"
ck "served js: statusEmbedFit exact fill (no -20 gap)" "$(has "$CJS" 'Math\.round\(window\.innerHeight - top\)\)')" "$(not_has "$CJS" 'window\.innerHeight - top - 20')"
ck "served js: 72vh inline height GONE" "$(not_has "$CJS" 'height: "72vh"')"
ck "served js: r28 bus still intact (click-only ask)" "$(has "$CJS" 'addEventListener\("click", \(\) => gyroAsk\(false\), \{ capture: true, passive: true \}\)')"
ck "served js: r27 damped rAF loop intact" "$(has "$CJS" '1 - Math\.exp\(-dt \* 9 \* spd\)')"
CSS=$(curl -s "$B/public/configure.css?v=189")
CSSBLEED=$(has "$CSS" 'margin-left: -24px;')$(has "$CSS" '\.status-embed-box \{')
ck "served css: status-embed-box full-bleed (-24px)" "$([ "$CSSBLEED" = "11" ] && echo 1 || echo 0)"
ck "served css: status-embed-box mobile (-16px)" "$(has "$CSS" '\.status-embed-box \{ margin-left: -16px; margin-right: -16px; \}')"
ck "served css: .tilt-status row styles intact" "$(has "$CSS" '\.tilt-status \{ display: flex; align-items: center; gap: 8px;')"
ck "served css: transform transition still absent" "$(not_has "$CSS" 'transition: transform \.35s')"
STATUS=$(curl -s "$B/status")
EMBEDW=$(has "$STATUS" 'body\.embed-mode \.app-shell \{')$(has "$STATUS" 'width: 100%;')
ck "status page: embed-mode shell full width" "$([ "$EMBEDW" = "11" ] && echo 1 || echo 0)"

echo "══ ② real browser: r29-contract probe ══"
PLAYWRIGHT_OUT=$(BASE=$B node scripts/task285r28_ui_probe.mjs 2>&1)
echo "$PLAYWRIGHT_OUT" | tail -34
ck "ui probe: 0 default flat + dial + status row + axis split + iOS branches" "$(has "$PLAYWRIGHT_OUT" 'R28 UI PROBE: ALL PASS')"

echo "══ ③ /api/activity live route against the real store ══"
S=$(curl -s -X POST "$B/api/activity/not-a-uuid" -H 'Content-Type: application/json' -d '{"password":"x"}')
ck "400 on malformed uuid" "$(has "$S" 'Invalid UUID format')"
S=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/activity/$UUID_OK" -H 'Content-Type: application/json' -d '{}')
ck "400 on missing password" "$([ "$S" = "400" ] && echo 1 || echo 0)"
SAVE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' \
  -d '{"config":{"source_castle":"on","res_1080":"on"},"password":"r29-pass-123"}')
ck "account created via /api/config/save" "$(has "$SAVE" '"success":true')"
ACC_UUID=$(echo "$SAVE" | sed -n 's/.*"userUUID":"\([^"]*\)".*/\1/p')
ck "save returns the minted uuid" "$([ ${#ACC_UUID} = 36 ] && echo 1 || echo 0)"
NOACCT="c26a5c7e-0000-4c22-9d55-1f2e3d4c5b6a"
S=$(curl -s -X POST "$B/api/activity/$NOACCT" -H 'Content-Type: application/json' -d '{"password":"whatever","push":[]}')
ck "401 on unknown (untrusted) uuid" "$(has "$S" 'Invalid UUID or password')"
S=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' \
  -d '{"password":"r29-pass-123","push":[{"m":"Enabled Castle","t":1710000000000},{"m":"Tilt degrees: 90°","t":1710000001000}]}')
ck "sync 200 with merged entries" "$(has "$S" '"entries":\[')"
ck "pushed settings row present" "$(has "$S" 'Enabled Castle')"
S2=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' -d '{"password":"r29-pass-123","push":[{"m":"Enabled Castle","t":1710000000000}]}')
ck "re-push stored nothing new (idempotent)" "$(has "$S2" '"stored":0')"

echo "══ ④ pure batteries ══"
for t in task285r29_unit task285r28_unit task285r27_unit task285r26_unit task285r25_unit task100_unit task141_unit task143_unit; do
  if node "scripts/$t.mjs" > "/tmp/r29_battery/$t.out" 2>&1; then ck "$t green" 1; else ck "$t green" 0; tail -5 "/tmp/r29_battery/$t.out"; fi
done
if node scripts/task124_unit.cjs > /tmp/r29_battery/task124u.out 2>&1; then ck "task124_unit green" 1; else ck "task124_unit green" 0; tail -5 /tmp/r29_battery/task124u.out; fi

echo "══ ⑤ live-API registry suites ══"
if BASE=$B node scripts/task110_config_sync.mjs > /tmp/r29_battery/t110.out 2>&1; then ck "task110_config_sync green" 1; else ck "task110_config_sync green" 0; tail -5 /tmp/r29_battery/t110.out; fi
if node scripts/task124_e2e_sync.mjs > /tmp/r29_battery/t124e.out 2>&1; then ck "task124_e2e_sync green (self-hosted)" 1; else ck "task124_e2e_sync green (self-hosted)" 0; tail -5 /tmp/r29_battery/t124e.out; fi

echo ""
echo "══ R29 BOOT BATTERY: $pass pass / $fail fail ══"
[ "$fail" = "0" ] || exit 1
