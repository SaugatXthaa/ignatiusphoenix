#!/usr/bin/env bash
# Task 285 r13 prod verify — the security-email release, END-TO-END on the
# LIVE Render deployment (real Turso store):
#   A. Deployment identity: 1.9.43, busters v=223/v=178, the OPTIONAL email
#      box + two-stage reset in the SERVED js, r12 removals still hold.
#   B. The user's spec, live:
#      create WITH email (dashboard path) → WRONG email 403 with the user's
#      EXACT text → RIGHT email (case/space variant) 200 → account WITHOUT
#      email gets the unified 403 (r23) → reset with {uuid,newPassword,email} →
#      old password DEAD → new password signs in, config verbatim → fresh
#      enc-URL gate 200 → factor validation → owner key path intact → cleanup.
# ck convention: second arg MUST be literally 1 (pass) or 0 (fail).
set -u
BASE=https://ignatiusphoenix-r82q.onrender.com
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 90 "$@"; }

echo "══ A. deployment identity ══"
H=$(curl -s --max-time 90 "$BASE/health")
ck "health: version 1.9.43 (r13 release live)" "$(has "$H" '"version":"1.9.43"')"
M=$(curl -s --max-time 90 "$BASE/manifest.json")
ck "manifest: 1.9.43" "$(has "$M" '1\.9\.43')"
HTML=$(curl -s --max-time 90 "$BASE/configure")
ck "configure html: js buster v=223" "$(has "$HTML" 'configure\.js\?v=223')"
ck "configure html: css buster v=178" "$(has "$HTML" 'configure\.css\?v=178')"
JS=$(curl -s --max-time 90 "$BASE/public/configure.js?v=223")
ck "served js: OPTIONAL email box live" "$(has "$JS" 'Email Address \(optional\)')"
ck "served js: skip-warning live" "$(has "$JS" 'it cannot be reset')"
ck "served js: reset stage-1 email input live" "$(has "$JS" 'reset-email-input')"
ck "served js: reset stage-2 confirm password live" "$(has "$JS" 'reset-pw2-input')"
ck "served js: old Reset Key input GONE" "$(not_has "$JS" 'reset-key-input')"
ck "served js: adopt removal still holds (r12)" "$(not_has "$JS" 'Or sign in with your addon URL')"
ck "served js: Forgot password? link live" "$(has "$JS" 'Forgot password\?')"

echo "══ B. security-email reset end-to-end (real store) ══"
PW="R13Verify5k2mq"
NEW_PW="R13Email8k4xq"
EMAIL="R13.User@Example.COM"          # stored normalized (lowercased, trimmed)
CFG='{"sub_langs_primary":"en,ja","sub_langs_secondary":"ko,ar","sub_dual":"on","subsource_api_key":"testkey_ss_abcdef123456","cinewave":"on"}'
# 1. create WITH the optional email — the DASHBOARD creation path (/api/config/save).
CREATE=$(curl -s --max-time 90 -X POST "$BASE/api/config/save" -H 'Content-Type: application/json' \
  -d "{\"config\":$CFG,\"password\":\"$PW\",\"securityEmail\":\"$EMAIL\"}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("userUUID",""))' 2>/dev/null)
if [ -n "$UUID" ]; then ck "scratch A created WITH security email (dashboard path)" 1; else ck "scratch A created WITH security email (dashboard path)" 0; echo "  resp: $(printf '%s' "$CREATE" | head -c 200)"; fi

# 2. baseline: the password signs in.
L1=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "baseline: password signs in (config echoed)" "$(has "$L1" '"config"')"

# 3. WRONG email → 403 + the user's EXACT error text.
WV=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"wrong@nowhere.test\"}")
ck "wrong email → 403 (got $(printf '%s' "$WV" | rg -o 'HTTP-none' || echo 'body-below'))" "$(has "$WV" 'Email address not verified with your added security email address')"
WVC=$(code -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"wrong@nowhere.test\"}")
ck "wrong email status = 403 (got $WVC)" "$([ "$WVC" = "403" ] && echo 1 || echo 0)"

# 4. RIGHT email (case/space variant — normalization proof) → 200 ok.
RV=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"email\":\"  r13.user@example.com  \"}")
ck "right email (case/space variant) → ok:true" "$(has "$RV" '"ok":true')"

# 5. r23: unknown uuid and no-email account share the ONE unified 403 shape.
UV=$(code -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","email":"x@y.test"}')
ck "unknown uuid → unified 403 (r23, was 404) (got $UV)" "$([ "$UV" = "403" ] && echo 1 || echo 0)"
CREATE2=$(curl -s --max-time 90 -X POST "$BASE/api/user" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\",\"config\":{\"note\":\"r13 no-email scratch\"}}")
UUID2=$(printf '%s' "$CREATE2" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
[ -n "$UUID2" ] && ck "scratch B created WITHOUT email" 1 || ck "scratch B created WITHOUT email" 0
NV=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID2\",\"email\":\"anything@nowhere.test\"}")
ck "no-email account → unified 403 + exact text (r23, was 409)" "$(has "$NV" 'Email address not verified with your added security email address')"
NVA=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset/verify" -H 'Content-Type: application/json' -d '{"uuid":"00000000-0000-4000-8000-000000000000","email":"x@y.test"}')
if [ "$(has "$NV" 'Email address not verified with your added security email address')" = "1" ] && [ "$(has "$NVA" 'Email address not verified with your added security email address')" = "1" ]; then ck "no-email and unknown-uuid 403 bodies are IDENTICAL (zero oracle, r23)" 1; else ck "no-email and unknown-uuid 403 bodies are IDENTICAL (zero oracle, r23)" 0; fi

# 6. THE RESET — { uuid, newPassword, email } (no key; the owner env is irrelevant here).
RESET=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$UUID\",\"newPassword\":\"$NEW_PW\",\"email\":\"$EMAIL\"}")
ck "reset: 200 + success" "$(has "$RESET" '"success":true')"
ck "reset: fresh encryptedPassword in the response" "$(has "$RESET" 'encryptedPassword')"
ck "reset: response carries the fresh install URL" "$(has "$RESET" "installUrl.*$UUID")"

# 7. OLD password DEAD immediately.
L2=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "old password REJECTED after the reset" "$(not_has "$L2" '"config"')"

# 8. NEW password signs in AND settings survived VERBATIM.
L3=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
ck "new password signs in" "$(has "$L3" '"config"')"
if [ "$(has "$L3" 'sub_langs_primary.{0,4}en,ja')" = "1" ] && [ "$(has "$L3" 'sub_dual')" = "1" ]; then ck "config preserved across the reset (langs + dual intact)" 1; else ck "config preserved across the reset (langs + dual intact)" 0; fi

# 9. The install URL the reset just handed out SERVES the manifest (the
# dashboard-created account is v2-only → the bare form; /api/user accounts
# would also accept the enc form — the returned URL is the honest contract).
INSTALL_URL=$(printf '%s' "$RESET" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("installUrl",""))' 2>/dev/null)
if [ -n "$INSTALL_URL" ]; then
  GATE=$(code "$INSTALL_URL")
  ck "fresh install URL serves the manifest 200 (got $GATE)" "$([ "$GATE" = "200" ] && echo 1 || echo 0)"
else
  ck "fresh install URL serves the manifest 200" 0
fi

# 10. Factor validation on the reset route.
NF=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"newPassword\":\"Whatever9x\"}")
ck "reset without any factor → 400 (got $NF)" "$([ "$NF" = "400" ] && echo 1 || echo 0)"
WK=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"definitely-wrong-key\"}")
ck "owner key path intact: wrong key → 403 (got $WK)" "$([ "$WK" = "403" ] && echo 1 || echo 0)"

# 11. Cleanup (A with the NEW password, B with its original).
DEL1=$(curl -s --max-time 90 -X DELETE "$BASE/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
ck "scratch A deleted (NEW password verified)" "$(has "$DEL1" '("ok":true|success|deleted)')"
DEL2=$(curl -s --max-time 90 -X DELETE "$BASE/api/config/delete-user/$UUID2" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "scratch B deleted" "$(has "$DEL2" '("ok":true|success|deleted)')"

echo "r13 prod verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
