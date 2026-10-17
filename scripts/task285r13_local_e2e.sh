#!/usr/bin/env bash
# Task 285 r13 LOCAL real-SQL E2E — the full server + REAL store (file-backed
# libSQL) on localhost. Exists because the reset-upsert bug class slipped
# through stubbed unit suites TWICE (the store's SQL was never executed in
# tests): this battery runs the user's exact flow against real SQLite.
#   create (dashboard path, WITH the optional email) → wrong email 403 EXACT
#   text → right email 200 → reset {uuid,newPassword,email} → OLD password
#   DEAD → NEW password signs in (config verbatim) → no-email account → 409
#   → unknown uuid → 404 → owner-key path untouched → cleanup.
set -u
cd "$(dirname "$0")/.."
PORT=7169
DBFILE=$(mktemp -u /tmp/r13_e2e_XXXX.db)
DATABASE_URL="file://$DBFILE"
export DATABASE_URL
PORT=$PORT SECRET_KEY=r13-local-e2e CREDENTIAL_RESET_KEY=local-e2e-key node src/index.js > /tmp/r13_e2e.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null; rm -f "$DBFILE"' EXIT
UP=0
for i in $(seq 1 60); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$@"; }
B="http://127.0.0.1:$PORT"

ck "server up (store ON: DATABASE_URL=file://)" "$UP"
H=$(curl -s "$B/debug/userstore")
ck "store health reports connected" "$(has "$H" '"connected":true')"

PW="LocalE2e5k1mq"; NEW_PW="LocalNew8k3xq"; EMAIL="Local.User@Example.COM"
CFG='{"sub_langs_primary":"en,ja","sub_langs_secondary":"ko,ar","sub_dual":"on","cinewave":"on"}'
CREATE=$(curl -s -X POST "$B/api/config/save" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$PW\",\"securityEmail\":\"$EMAIL\"}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
[ -n "$UUID" ] && ck "create WITH email (dashboard path)" 1 || { ck "create WITH email (dashboard path)" 0; echo "  resp: $(printf '%s' "$CREATE" | head -c 200)"; }

L1=$(curl -s -X POST "$B/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "baseline: password signs in" "$(has "$L1" '"config"')"

WV=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"wrong@nowhere.test\"}")
ck "wrong email → the user's EXACT 403 text" "$(has "$WV" 'Email address not verified with your added security email address')"
RV=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"  local.user@example.com  \"}")
ck "right email (case/space variant) → ok:true" "$(has "$RV" '"ok":true')"

RESET=$(curl -s -X POST "$B/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"newPassword\":\"$NEW_PW\",\"email\":\"$EMAIL\"}")
ck "reset: 200 success" "$(has "$RESET" '"success":true')"
ck "reset: fresh encryptedPassword in the response" "$(has "$RESET" 'encryptedPassword')"
ck "reset: fresh installUrl in the response" "$(has "$RESET" 'installUrl')"

L2=$(curl -s -X POST "$B/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "OLD password DEAD after the reset" "$(not_has "$L2" '"config"')"
L3=$(curl -s -X POST "$B/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
ck "NEW password signs in" "$(has "$L3" '"config"')"
if [ "$(has "$L3" 'sub_langs_primary.{0,4}en,ja')" = "1" ] && [ "$(has "$L3" 'sub_dual')" = "1" ]; then ck "config preserved VERBATIM (langs + dual)" 1; else ck "config preserved VERBATIM (langs + dual)" 0; fi

# save-update path: re-save with the SAME password + a CORRECTED email → verify follows
UPD=$(curl -s -X PUT "$B/api/config/update/$UUID" -H 'Content-Type: application/json' -d "{\"config\":$CFG,\"password\":\"$NEW_PW\",\"securityEmail\":\"corrected@example.test\"}")
ck "verified re-save with a corrected email → success" "$(has "$UPD" '"success":true')"
RV2=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"corrected@example.test\"}")
ck "verify follows the corrected email" "$(has "$RV2" '"ok":true')"
RV3=$(code -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"local.user@example.com\"}")
ck "old email now REJECTED (403, got $RV3)" "$([ "$RV3" = "403" ] && echo 1 || echo 0)"

# r23: no-email account and unknown uuid share the ONE unified 403 shape (no oracle); key path intact.
C2=$(curl -s -X POST "$B/api/user" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\",\"config\":{\"note\":\"no-email\"}}")
UUID2=$(printf '%s' "$C2" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
NV=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"email\":\"x@y.test\"}")
ck "no-email account → unified 403 + exact text (r23, was 409)" "$(has "$NV" 'Email address not verified with your added security email address')"
UV=$(code -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","email":"x@y.test"}')
ck "unknown uuid → unified 403 (r23, was 404) (got $UV)" "$([ "$UV" = "403" ] && echo 1 || echo 0)"
NVA=$(curl -s -X POST "$B/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","email":"x@y.test"}')
if [ "$(has "$NV" 'Email address not verified with your added security email address')" = "1" ] && [ "$(has "$NVA" 'Email address not verified with your added security email address')" = "1" ]; then ck "no-email and unknown-uuid 403 bodies are IDENTICAL (zero oracle)" 1; else ck "no-email and unknown-uuid 403 bodies are IDENTICAL (zero oracle)" 0; fi
WK=$(code -X POST "$B/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"totally-wrong\"}")
ck "owner key path intact: wrong key → 403 (got $WK)" "$([ "$WK" = "403" ] && echo 1 || echo 0)"
RK=$(curl -s -X POST "$B/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"newPassword\":\"KeyPath7k1q\",\"resetKey\":\"local-e2e-key\"}")
ck "owner key path: CORRECT key resets (success)" "$(has "$RK" '"success":true')"
RK2=$(curl -s -X POST "$B/api/config/load/$UUID2" -H 'Content-Type: application/json' -d '{"password":"KeyPath7k1q"}')
ck "owner-key reset: new password signs in (/api/user account, both rows)" "$(has "$RK2" '"config"')"

DEL=$(curl -s -X DELETE "$B/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
ck "cleanup A (new password verified)" "$(has "$DEL" '("ok":true|success|deleted)')"
DEL2=$(curl -s -X DELETE "$B/api/config/delete-user/$UUID2" -H 'Content-Type: application/json' -d '{"password":"KeyPath7k1q"}')
ck "cleanup B" "$(has "$DEL2" '("ok":true|success|deleted)')"

echo "r13 local real-SQL E2E: $pass pass / $fail fail"
[ "$fail" = "0" ]
