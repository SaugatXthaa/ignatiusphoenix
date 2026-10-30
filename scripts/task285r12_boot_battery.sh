#!/usr/bin/env bash
# Task 285 r12 boot battery — the adopt-removal + safe-credential-reset
# release on top of the verbatim d79653f revert. Boots the real server (no
# DATABASE_URL → store fail-soft 503, exactly the documented local mode) and
# asserts what changed + what must NOT have changed.
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail) — computed
# explicitly, never a raw $? (the earlier inverted-polarity bug).
set -u
cd "$(dirname "$0")/.."
PORT=7167
PORT=$PORT SECRET_KEY=r12-boot-battery node src/index.js > /tmp/r12_boot.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

H=$(curl -s "http://127.0.0.1:$PORT/health")
ck "health: version 1.9.x (version-agnostic, r21)" "$(has "$H" '"version":"1\.9\.[0-9]+"')"

M=$(curl -s "http://127.0.0.1:$PORT/manifest.json")
ck "manifest: 1.9.x (version-agnostic, r21)" "$(has "$M" '1\.9\.[0-9]+')"

HTML=$(curl -s "http://127.0.0.1:$PORT/configure")
ck "configure html: js buster v=N (version-agnostic, r21)" "$(has "$HTML" 'configure\.js\?v=[0-9]+')"
ck "configure html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"

JS=$(curl -s "http://127.0.0.1:$PORT/public/configure.js")
ck "served js: non-empty" "$(has "$JS" 'function copyPlain')"
ck "served js: copyPlain still gesture-safe (r11 kept)" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"
ck "served js: copyAddonUrl watchdog still present (r11 kept)" "$(has "$JS" 'if \(!settled\.v\) legacyThenManual\(\);')"
ck "served js: adopt section REMOVED (user order)" "$(not_has "$JS" 'Or sign in with your addon URL')"
ck "served js: adopt flow removed" "$(not_has "$JS" 'adoptFromAddonUrl')"
ck "served js: credential parser removed" "$(not_has "$JS" 'function parseAddonCredential')"
ck "served js: Forgot password? link shipped" "$(has "$JS" 'Forgot password\?')"
ck "served js: reset dialog shipped" "$(has "$JS" 'reset-modal-title')"
ck "served js: reset posts the new route" "$(has "$JS" '/api/credential/reset')"
ck "served js: reset handback focuses the password field" "$(has "$JS" 'document\.getElementById\("login-pw-input"\)')"
ck "served js: honest revoked-URL copy" "$(has "$JS" 'previously installed addon URLs no longer work')"
ck "served js: fresh-URL copy is gesture-safe" "$(has "$JS" 'copyTextSync\(resetResult\.installUrl\)')"

# the reset route validates BEFORE the store layer; without a DB the store
# layer fails SOFT (503), never crash the boot
C1=$(code -X POST "http://127.0.0.1:$PORT/api/user" -H 'Content-Type: application/json' -d '{}')
[ "$C1" = "400" ] && ck "POST /api/user → 400 validation on empty body (route alive) (got $C1)" 1 || ck "POST /api/user → 400 validation on empty body (route alive) (got $C1)" 0

# r12: the EXPLICIT adopt route is GONE — a POST to /api/config/adopt now
# falls through to the generic /api/config/:sid sync-store route (documented
# d79653f behavior for any non-account sid). The honest assertion: the
# response can NEVER sign anyone in (no userUUID, no decrypted password,
# no install URL — the adoption semantics are gone).
A4=$(curl -s -X POST "http://127.0.0.1:$PORT/api/config/adopt" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","encryptedPassword":"PHX1.x"}')
ck "adopt endpoint: no userUUID in response (no sign-in possible)" "$(not_has "$A4" 'userUUID')"
ck "adopt endpoint: no decrypted password in response" "$(not_has "$A4" '"password"')"
ck "adopt endpoint: no install URL in response" "$(not_has "$A4" 'installUrl')"

C4=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{}')
[ "$C4" = "503" ] && ck "POST /api/credential/reset → 503 disabled without CREDENTIAL_RESET_KEY (got $C4)" 1 || ck "POST /api/credential/reset → 503 disabled without CREDENTIAL_RESET_KEY (got $C4)" 0

R4=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{}')
ck "disabled response names the env var" "$(has "$R4" 'CREDENTIAL_RESET_KEY')"

# boot battery run-2: WITH the env key set, validation gates fire before any
# store access (the store is still absent here → bad uuid never reaches it).
kill $SRV 2>/dev/null; sleep 0.5
PORT=$PORT SECRET_KEY=r12-boot-battery CREDENTIAL_RESET_KEY=battery-key-7f3a node src/index.js > /tmp/r12_boot2.log 2>&1 &
SRV=$!
UP2=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP2=1; break; fi
  sleep 0.5
done
ck "server booted run-2 (reset key set)" "$UP2"
C5=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"not-a-uuid","newPassword":"abcdef1","resetKey":"battery-key-7f3a"}')
[ "$C5" = "400" ] && ck "reset: bad uuid → 400 before store access (got $C5)" 1 || ck "reset: bad uuid → 400 before store access (got $C5)" 0
C6=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","newPassword":"abcdef1","resetKey":"wrong-key"}')
[ "$C6" = "403" ] && ck "reset: wrong key → 403 (timing-safe reject) (got $C6)" 1 || ck "reset: wrong key → 403 (timing-safe reject) (got $C6)" 0
C7=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","newPassword":"","resetKey":"battery-key-7f3a"}')
[ "$C7" = "400" ] && ck "reset: empty newPassword → 400 (got $C7)" 1 || ck "reset: empty newPassword → 400 (got $C7)" 0
# correct key + valid uuid → the store is DOWN here → honest 503 (fail-soft)
C8=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","newPassword":"abcdef1","resetKey":"battery-key-7f3a"}')
[ "$C8" = "503" ] && ck "reset: correct key, store down → 503 fail-soft (got $C8)" 1 || ck "reset: correct key, store down → 503 fail-soft (got $C8)" 0

echo "---- boot log tail ----"; tail -4 /tmp/r12_boot2.log
echo "r12 boot battery: $pass pass / $fail fail"
[ "$fail" = "0" ]
