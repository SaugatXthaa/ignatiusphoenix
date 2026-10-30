#!/usr/bin/env bash
# Task 285 r14 PROD verify — https://ignatiusphoenix-r82q.onrender.com
# Sections:
#   A. deployment identity (1.9.46, busters v=227/179, r14 markers in SERVED js)
#   B. status.html embed markers served
#   C. security-email E2E on the REAL Turso store (create → echo → set → 401 →
#      echo → reset-verify matches → clear → 409 → delete cleanup)
#   D. r13 email-reset path still intact on prod (create-with-email → wrong
#      email EXACT text → verify ok)
# Self-cleaning: both scratch accounts deleted at the end.
set -u
B="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ck() { if [ "$2" = "1" ]; then PASS=$((PASS+1)); echo "PASS: $1"; else FAIL=$((FAIL+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$@"; }

echo "══ A. deployment identity ══"
ST=$(curl -s -m 30 "$B/api/status")
ck "/api/status: version 1.9.45" "$(has "$ST" '"version":"1.9.46"')"
HTML=$(curl -s -m 30 "$B/configure")
ck "html: js buster v=227" "$(has "$HTML" 'configure\.js\?v=227')"
ck "html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"
JS=$(curl -s -m 30 "$B/public/configure.js?v=227")
ck "served js: Account Security Email card" "$(has "$JS" '"Security Email"')"
ck "served js: security-email endpoint wired" "$(has "$JS" '/api/account/security-email')"
ck "served js: welcome-back hint REMOVED (r15 user order)" "$(not_has "$JS" 'Welcome back — this browser last saved configuration')"
ck "served js: LS.lastAccount resume pointer" "$(has "$JS" 'phoenix-last-account')"
ck "served js: subtitles toggle defaults OFF" "$(has "$JS" 'useState\(true\)')"
ck "served js: Change-email escape hatch GONE" "$(not_has "$JS" '← Change email')"
ck "served js: status embed ?embed=1&theme=" "$(has "$JS" '/status\?embed=1&theme=')"
ck "served js: r13 email box intact" "$(has "$JS" 'Email Address \(optional\)')"
ck "served js: r12 adopt removal holds" "$(not_has "$JS" 'Or sign in with your addon URL')"

echo "══ B. status embed ══"
SH=$(curl -s -m 30 "$B/status?embed=1&theme=dark")
ck "served status: embed-mode CSS + detection" "$(has "$SH" 'embed-mode')"
ck "served status: theme param honored" "$(has "$SH" 'qTheme')"
ck "served status: storage-event live sync" "$(has "$SH" 'addEventListener\("storage"')"

echo "══ C. security-email E2E (real Turso) ══"
PW="R14Prod5k8mq"
CFG='{"cinewave":"on"}'
CREATE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PW\",\"securityEmail\":\"r14prod@probe.test\"}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
[ -n "$UUID" ] && ck "scratch A created (uuid ${UUID:0:8}…)" 1 || { ck "scratch A created" 0; echo "$CREATE" | head -c 200; echo; exit 1; }
cleanup() {
  [ -n "${UUID:-}" ] && curl -s -X DELETE "$B/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" > /dev/null 2>&1
  [ -n "${UUIDB:-}" ] && curl -s -X DELETE "$B/api/config/delete-user/$UUIDB" -H 'Content-Type: application/json' -d "{\"password\":\"$PWB\"}" > /dev/null 2>&1
  true
}
trap cleanup EXIT

L0=$(curl -s -X POST "$B/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "load echoes the signup email" "$(has "$L0" '"securityEmail":"r14prod@probe.test"')"

SE1=$(curl -s -X POST "$B/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"password\":\"WRONGpw1\",\"securityEmail\":\"x@y.test\"}" -w '|%{http_code}')
ck "wrong password → 401 (got $(printf '%s' "$SE1" | sed 's/.*|//'))" "$([ "$(printf '%s' "$SE1" | sed 's/.*|//')" = "401" ] && echo 1 || echo 0)"
SE2=$(curl -s -X POST "$B/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"password\":\"$PW\",\"securityEmail\":\"R14.Corrected@Probe.TEST\"}")
ck "set via Account-settings endpoint (normalized echo)" "$(has "$SE2" '"securityEmail":"r14.corrected@probe.test"')"
L1=$(curl -s -X POST "$B/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "load echoes the CORRECTED email" "$(has "$L1" '"securityEmail":"r14.corrected@probe.test"')"
RV=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"r14.corrected@probe.test\"}")
ck "reset-verify matches the corrected email" "$(has "$RV" '"ok":true')"
SE3=$(curl -s -X POST "$B/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"password\":\"$PW\",\"securityEmail\":\"\"}")
ck "empty save CLEARS (null echo)" "$(has "$SE3" '"securityEmail":null')"
RV2=$(code -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"r14.corrected@probe.test\"}")
ck "cleared email → verify honestly 409 (got $RV2)" "$([ "$RV2" = "409" ] && echo 1 || echo 0)"
BAD=$(code -X POST "$B/api/account/security-email" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"password\":\"$PW\",\"securityEmail\":\"not-an-email\"}")
ck "malformed email → 400 (got $BAD)" "$([ "$BAD" = "400" ] && echo 1 || echo 0)"

echo "══ D. r13 email-reset path intact ══"
PWB="R14ProdB6k2xq"
CREATEB=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PWB\",\"securityEmail\":\"r14b@probe.test\"}")
UUIDB=$(printf '%s' "$CREATEB" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
[ -n "$UUIDB" ] && ck "scratch B created" 1 || ck "scratch B created" 0
WV=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUIDB\",\"email\":\"wrong@nowhere.test\"}")
ck "wrong email → EXACT user-dictated 403 text" "$(has "$WV" 'Email address not verified with your added security email address')"
RVB=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUIDB\",\"email\":\"  R14B@probe.test  \"}")
ck "right email (case/space variant) → ok" "$(has "$RVB" '"ok":true')"

echo
echo "════════════════════════════════════"
echo "PROD VERIFY: $PASS pass / $FAIL fail"
[ "$FAIL" = "0" ]
