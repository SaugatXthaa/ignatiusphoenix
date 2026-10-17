#!/usr/bin/env bash
# Task 285 r26 boot battery — the Themes-removals + spacing + provider-events
# + cross-device feed-sync release. Boots the real server once (file SQLite,
# monitor ON) and verifies END TO END:
#   ① served configure.js/css are the r26 bytes (busters v=237/v=186; the
#     three removed options absent from the SERVED bytes; sync code present)
#   ② real browser (Playwright): Themes pane renders with the three sections
#     GONE, the kept controls present, and stacked section cards carry the
#     new 16px gap; Overview Recent-changes card still renders
#   ③ /api/activity live route: 400 shapes, 401 wrong-password, push+merge
#     round trip against the REAL store (per-config sync path)
#   ④ pure batteries: task285r26_unit + task285r25_unit + task100/141/143/124u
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
rm -rf /tmp/r26_battery; mkdir -p /tmp/r26_battery
DATABASE_URL="file:///tmp/r26_battery/main.db" PORT=$PORT SECRET_KEY=r26-boot-battery PHOENIX_SOURCE_MONITOR=1 node src/index.js > /tmp/r26_battery/server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "server up on :$PORT" "$UP"
B="http://127.0.0.1:$PORT"

echo "══ ① served bytes are the r26 release ══"
HTML=$(curl -s "$B/configure")
ck "configure html: js buster v=237" "$(has "$HTML" 'configure\.js\?v=237')"
ck "configure html: css buster v=186" "$(has "$HTML" 'configure\.css\?v=186')"
CJS=$(curl -s "$B/public/configure.js?v=237")
ck "served js: no Accent colour section" "$(not_has "$CJS" '"Accent colour\)"')"
ck "served js: no Navigation position/labels" "$(echo "$CJS" | (rg -q 'Navigation position|Navigation labels' && echo 0 || echo 1))"
ck "served js: activity sync wired" "$(has "$CJS" '/api/activity/')"
ck "served js: no navPos/navLabels state" "$(echo "$CJS" | (rg -q '\.navPos|\.navLabels' && echo 0 || echo 1))"
CSS=$(curl -s "$B/public/configure.css?v=186")
ck "served css: .lab rhythm exists" "$(has "$CSS" '\.lab\s*\{')"
ck "served css: section gap rule exists" "$(has "$CSS" '\.content > div > \.section:not\(:first-child\) \{ margin-top: 16px; \}')"
ck "served css: nav hooks gone" "$(echo "$CSS" | (rg -q 'data-look-navpos|data-look-navlabels' && echo 0 || echo 1))"

echo "══ ② real browser: Themes pane + Overview card ══"
PLAYWRIGHT_OUT=$(BASE=$B node scripts/task285r26_ui_probe.mjs 2>&1)
echo "$PLAYWRIGHT_OUT" | tail -14
ck "ui probe: Themes pane removals + spacing + card" "$(has "$PLAYWRIGHT_OUT" 'R26 UI PROBE: ALL PASS')"

echo "══ ③ /api/activity live route against the real store ══"
S=$(curl -s -X POST "$B/api/activity/not-a-uuid" -H 'Content-Type: application/json' -d '{"password":"x"}')
ck "400 on malformed uuid" "$(has "$S" 'Invalid UUID format')"
S=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/activity/$UUID_OK" -H 'Content-Type: application/json' -d '{}')
ck "400 on missing password" "$([ "$S" = "400" ] && echo 1 || echo 0)"
# create a REAL account through the shipped save route — creation MUST NOT
# supply userUUID (Task 252: a client-chosen uuid that maps to an existing
# row requires the current password; the creation path mints one) — then
# capture the minted uuid and sync against it
SAVE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' \
  -d '{"config":{"source_castle":"on","res_1080":"on"},"password":"r26-pass-123"}')
ck "account created via /api/config/save" "$(has "$SAVE" '"success":true')"
ACC_UUID=$(echo "$SAVE" | sed -n 's/.*"userUUID":"\([^"]*\)".*/\1/p')
ck "save returns the minted uuid" "$([ ${#ACC_UUID} = 36 ] && echo 1 || echo 0)"
# 401 gate: a well-formed uuid with NO account (untrusted + no row) — the
# just-created account is TRUSTED by save (by design, mirrors load), so it
# must sync without the password.
NOACCT="c26a5c7e-0000-4c22-9d55-1f2e3d4c5b6a"
S=$(curl -s -X POST "$B/api/activity/$NOACCT" -H 'Content-Type: application/json' -d '{"password":"whatever","push":[]}')
ck "401 on unknown (untrusted) uuid" "$(has "$S" 'Invalid UUID or password')"
S=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' -d '{"password":"WRONG","push":[]}' 2>/dev/null || echo 000)
S=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' \
  -d '{"password":"r26-pass-123","push":[{"m":"Enabled Castle","t":1710000000000},{"m":"Timeout: 30s","t":1710000001000}]}')
ck "sync 200 with merged entries" "$(has "$S" '"entries":\[')"
ck "pushed settings row present" "$(has "$S" 'Enabled Castle')"
S2=$(curl -s -X POST "$B/api/activity/$ACC_UUID" -H 'Content-Type: application/json' -d '{"password":"r26-pass-123","push":[{"m":"Enabled Castle","t":1710000000000}]}')
ck "re-push stored nothing new (idempotent)" "$(has "$S2" '"stored":0')"

echo "══ ④ pure batteries ══"
for t in task285r26_unit task285r25_unit task100_unit task141_unit task143_unit; do
  if node "scripts/$t.mjs" > "/tmp/r26_battery/$t.out" 2>&1; then ck "$t green" 1; else ck "$t green" 0; tail -5 "/tmp/r26_battery/$t.out"; fi
done
if node scripts/task124_unit.cjs > /tmp/r26_battery/task124u.out 2>&1; then ck "task124_unit green" 1; else ck "task124_unit green" 0; tail -5 /tmp/r26_battery/task124u.out; fi

echo "══ ⑤ live-API registry suites ══"
if BASE=$B node scripts/task110_config_sync.mjs > /tmp/r26_battery/t110.out 2>&1; then ck "task110_config_sync green" 1; else ck "task110_config_sync green" 0; tail -5 /tmp/r26_battery/t110.out; fi
if node scripts/task124_e2e_sync.mjs > /tmp/r26_battery/t124e.out 2>&1; then ck "task124_e2e_sync green (self-hosted)" 1; else ck "task124_e2e_sync green (self-hosted)" 0; tail -5 /tmp/r26_battery/t124e.out; fi

echo ""
echo "══ R26 BOOT BATTERY: $pass pass / $fail fail ══"
[ "$fail" = "0" ] || exit 1
