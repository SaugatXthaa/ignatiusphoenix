#!/usr/bin/env bash
# Task 285 r13 boot battery — the security-email release (optional email at
# signup + email-verified two-stage password reset) on top of the d79653f
# revert. Boots the real server TWICE (no DATABASE_URL → store fail-soft 503,
# exactly the documented local mode) and asserts what changed + what must
# NOT have changed.
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail).
set -u
cd "$(dirname "$0")/.."
PORT=7168
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if echo "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if echo "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
UUID_OK="a1b2c3d4-1111-4222-8333-abcdefabcdef"

echo "══ boot 1: NO CREDENTIAL_RESET_KEY (the email path must NOT be gated) ══"
PORT=$PORT SECRET_KEY=r13-boot-battery node src/index.js > /tmp/r13_boot1.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "boot 1: server up" "$UP"

H=$(curl -s "http://127.0.0.1:$PORT/health")
ck "health: version 1.9.x (version-agnostic, r21)" "$(has "$H" '"version":"1\.9\.[0-9]+"')"
M=$(curl -s "http://127.0.0.1:$PORT/manifest.json")
ck "manifest: 1.9.x (version-agnostic, r21)" "$(has "$M" '1\.9\.[0-9]+')"

HTML=$(curl -s "http://127.0.0.1:$PORT/configure")
ck "configure html: js buster v=N (version-agnostic, r21)" "$(has "$HTML" 'configure\.js\?v=[0-9]+')"
ck "configure html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"

JS=$(curl -s "http://127.0.0.1:$PORT/public/configure.js")
ck "served js: OPTIONAL email box live" "$(has "$JS" 'Email Address \(optional\)')"
ck "served js: skip-warning live (user order)" "$(has "$JS" 'it cannot be reset')"
ck "served js: two-stage reset (email input)" "$(has "$JS" 'reset-email-input')"
ck "served js: two-stage reset (confirm password)" "$(has "$JS" 'reset-pw2-input')"
ck "served js: verify stage button" "$(has "$JS" '"Verify email"')"
ck "served js: old Reset Key input GONE" "$(not_has "$JS" 'reset-key-input')"
ck "served js: adopt removal still holds (r12)" "$(not_has "$JS" 'Or sign in with your addon URL')"
ck "served js: r11 gesture-safe copy still in" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"

# verify route validation order: rate → uuid → email → STORE(503 fail-soft)
V1=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"short","email":"a@b.co"}')
ck "verify: bad uuid → 400 (got $V1)" "$([ "$V1" = "400" ] && echo 1 || echo 0)"
V2=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"email\":\"\"}")
ck "verify: missing email → 400 (got $V2)" "$([ "$V2" = "400" ] && echo 1 || echo 0)"
V3=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"email\":\"not-an-email\"}")
ck "verify: malformed email → 400 (got $V3)" "$([ "$V3" = "400" ] && echo 1 || echo 0)"
V4=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"email\":\"a@b.co\"}" -w '|%{http_code}')
ck "verify: valid input → 503 store fail-soft (got $(printf '%s' "$V4" | sed 's/.*|//'))" "$([ "$(printf '%s' "$V4" | sed 's/.*|//')" = "503" ] && echo 1 || echo 0)"

# reset route: the EMAIL path bypasses the owner-env gate (store 503, not "not configured")
R1=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"Whatever9x\",\"email\":\"a@b.co\"}" -w '|%{http_code}')
ck "reset(email, env unset): NOT gated by the env — 503 store fail-soft (got $(printf '%s' "$R1" | sed 's/.*|//'))" "$([ "$(printf '%s' "$R1" | sed 's/.*|//')" = "503" ] && echo 1 || echo 0)"
ck "reset(email): the not-configured message ABSENT on the email path" "$(not_has "$R1" 'not configured on this deployment')"
R2=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"Whatever9x\"}" -w '|%{http_code}')
ck "reset(no factor, env unset): 503 not-configured (got $(printf '%s' "$R2" | sed 's/.*|//'))" "$([ "$(printf '%s' "$R2" | sed 's/.*|//')" = "503" ] && echo 1 || echo 0)"
ck "reset(no factor): message names CREDENTIAL_RESET_KEY" "$(has "$R2" 'CREDENTIAL_RESET_KEY')"

kill $SRV 2>/dev/null; wait $SRV 2>/dev/null

echo "══ boot 2: CREDENTIAL_RESET_KEY set (factor validation, store still down) ══"
PORT=$PORT SECRET_KEY=r13-boot-battery CREDENTIAL_RESET_KEY=boot2-key node src/index.js > /tmp/r13_boot2.log 2>&1 &
SRV=$!
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
ck "boot 2: server up" "$UP"

B1=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"Whatever9x\"}" -w '|%{http_code}')
ck "reset(no factor, env set): 400 one-factor-required (got $(printf '%s' "$B1" | sed 's/.*|//'))" "$([ "$(printf '%s' "$B1" | sed 's/.*|//')" = "400" ] && echo 1 || echo 0)"
ck "reset(no factor): the exact factor message" "$(has "$B1" 'Either the security email or the reset key is required')"
B2=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d '{"uuid":"short","newPassword":"Whatever9x","email":"a@b.co"}')
ck "reset: bad uuid → 400 (got $B2)" "$([ "$B2" = "400" ] && echo 1 || echo 0)"
B3=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"\",\"email\":\"a@b.co\"}")
ck "reset: empty newPassword → 400 (got $B3)" "$([ "$B3" = "400" ] && echo 1 || echo 0)"
B4=$(code -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"Whatever9x\",\"email\":\"bad-email\"}")
ck "reset: malformed email → 400 (got $B4)" "$([ "$B4" = "400" ] && echo 1 || echo 0)"
B5=$(curl -s -X POST "http://127.0.0.1:$PORT/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID_OK\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"wrong\"}" -w '|%{http_code}')
ck "reset(wrong key, env set): 403 Invalid reset key (got $(printf '%s' "$B5" | sed 's/.*|//'))" "$([ "$(printf '%s' "$B5" | sed 's/.*|//')" = "403" ] && echo 1 || echo 0)"

echo "r13 boot battery: $pass pass / $fail fail"
[ "$fail" = "0" ]
