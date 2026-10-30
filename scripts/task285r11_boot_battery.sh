#!/usr/bin/env bash
# Task 285 r11 boot battery — the fix release on top of verbatim d79653f.
# Boots the real server (no DATABASE_URL → store fail-soft 503, exactly the
# documented local mode) and asserts what changed + what must NOT have changed.
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail) — computed
# explicitly, never a raw $? (the earlier inverted-polarity bug).
set -u
cd "$(dirname "$0")/.."
PORT=7167
PORT=$PORT SECRET_KEY=r11-boot-battery node src/index.js > /tmp/r11_boot.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
ck "server booted (health 200)" "$UP"
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

H=$(curl -s "http://127.0.0.1:$PORT/health")
ck "health: version 1.9.40" "$(has "$H" '"version":"1.9.40"')"

M=$(curl -s "http://127.0.0.1:$PORT/manifest.json")
ck "manifest: 1.9.40" "$(has "$M" '1\.9\.40')"

HTML=$(curl -s "http://127.0.0.1:$PORT/configure")
ck "configure html: js buster v=221" "$(has "$HTML" 'configure\.js\?v=221')"
ck "configure html: css buster v=176" "$(has "$HTML" 'configure\.css\?v=176')"

JS=$(curl -s "http://127.0.0.1:$PORT/public/configure.js?v=221")
ck "served js: non-empty" "$(has "$JS" 'function copyPlain')"
ck "served js: copyPlain is gesture-safe (copyTextSync first)" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"
ck "served js: copyPlain watchdog present" "$(has "$JS" 'if \(!settled\.v\) done\(\);')"
ck "served js: copyAddonUrl watchdog present" "$(has "$JS" 'if \(!settled\.v\) legacyThenManual\(\);')"
ck "served js: bare-uuid handoff message" "$(has "$JS" 'filled in — that URL has no embedded password')"
ck "served js: handoff focuses password field" "$(has "$JS" 'document\.getElementById\("login-pw-input"\)')"
ck "served js: old dead-end error GONE" "$(not_has "$JS" 'No credential found — use the addon URL that contains the PHX1')"
ck "served js: adopt section intact (r7 verbatim)" "$(has "$JS" 'Or sign in with your addon URL')"
ck "served js: no-uuid guidance improved" "$(has "$JS" 'No UUID found in that text — in Stremio open this addon')"

# the account store stays d79653f-verbatim: routes validate before the store
# layer; without a DB the store layer fails SOFT (503), never crash the boot
C1=$(code -X POST "http://127.0.0.1:$PORT/api/user" -H 'Content-Type: application/json' -d '{}')
[ "$C1" = "400" ] && ck "POST /api/user → 400 validation on empty body (route alive) (got $C1)" 1 || ck "POST /api/user → 400 validation on empty body (route alive) (got $C1)" 0
C2=$(code -X POST "http://127.0.0.1:$PORT/api/config/adopt" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","encryptedPassword":"PHX1.x"}')
[ "$C2" = "503" ] && ck "store fail-soft: POST /api/config/adopt → 503 without DB (got $C2)" 1 || ck "store fail-soft: POST /api/config/adopt → 503 without DB (got $C2)" 0

echo "---- boot log tail ----"; tail -4 /tmp/r11_boot.log
echo "r11 boot battery: $pass pass / $fail fail"
[ "$fail" = "0" ]
