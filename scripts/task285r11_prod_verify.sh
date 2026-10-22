#!/usr/bin/env bash
# Task 285 r11 prod verify — the two client fixes, verified against the LIVE
# Render deployment (which auto-deployed commit 8386ac5 = verbatim d79653f +
# the two client fixes + VERSION/busters).
#   A. Deployment identity: 1.9.40, busters v=221/v=176, r11 markers in the
#      SERVED configure.js, dead-end error absent.
#   B. The addon-URL sign-in cure, END-TO-END on the real Turso-backed store:
#      create → the BARE-UUID handoff endpoint the client now guides to
#      (POST /api/config/load/:uuid with the password) → the PHX1 adopt path
#      (unchanged) → save via the adopted password → cleanup.
set -u
BASE=https://ignatiusphoenix-r82q.onrender.com
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 90 "$@"; }

echo "══ A. deployment identity ══"
H=$(curl -s --max-time 90 "$BASE/health")
ck "health: version 1.9.40 (r11 fix release live)" "$(has "$H" '"version":"1.9.40"')"

M=$(curl -s --max-time 90 "$BASE/manifest.json")
ck "manifest: 1.9.40" "$(has "$M" '1\.9\.40')"

HTML=$(curl -s --max-time 90 "$BASE/configure")
ck "configure html: js buster v=221" "$(has "$HTML" 'configure\.js\?v=221')"
ck "configure html: css buster v=176" "$(has "$HTML" 'configure\.css\?v=176')"

JS=$(curl -s --max-time 90 "$BASE/public/configure.js?v=221")
ck "served js: copyPlain gesture-safe (copyTextSync first)" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"
ck "served js: copyPlain watchdog" "$(has "$JS" 'if \(!settled\.v\) done\(\);')"
ck "served js: copyAddonUrl watchdog" "$(has "$JS" 'if \(!settled\.v\) legacyThenManual\(\);')"
ck "served js: bare-uuid handoff message" "$(has "$JS" 'filled in — that URL has no embedded password')"
ck "served js: handoff focuses the password field" "$(has "$JS" 'document\.getElementById\("login-pw-input"\)')"
ck "served js: old dead-end error GONE" "$(not_has "$JS" 'No credential found — use the addon URL that contains the PHX1')"
ck "served js: adopt section intact (r7 verbatim)" "$(has "$JS" 'Or sign in with your addon URL')"

echo "══ B. addon-URL sign-in end-to-end (real store) ══"
PW="R11Verify8k3mq"
CREATE=$(curl -s --max-time 90 -X POST "$BASE/api/user" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\",\"config\":{\"sub_langs_primary\":\"en,ja\",\"sub_langs_secondary\":\"ko,ar\",\"sub_dual\":\"on\",\"subsource_api_key\":\"testkey_ss_abcdef123456\",\"jimaku_api_key\":\"testkey_jm_abcdef123456\",\"cinewave\":\"on\"}}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
ENC=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("encryptedPassword",""))' 2>/dev/null)
if [ -n "$UUID" ] && [ -n "$ENC" ]; then ck "scratch account created (uuid + PHX1 credential issued)" 1; else ck "scratch account created (uuid + PHX1 credential issued)" 0; echo "  create resp: $(printf '%s' "$CREATE" | head -c 200)"; fi

# What the img_5169 dialog does AFTER the fix: the user pastes their BARE-uuid
# addon URL → the client parses the uuid, prefills it, guides to the password
# step → Load fires POST /api/config/load/<uuid> with the password.
LOAD=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "bare-uuid handoff endpoint: POST /api/config/load/:uuid with password → 200 + config" "$(has "$LOAD" '"config"')"

# The PHX1 adopt path must be untouched (r7 verbatim): the compact URL paste.
ADOPT=$(curl -s --max-time 90 -X POST "$BASE/api/config/adopt" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"encryptedPassword\":\"$ENC\"}")
ck "PHX1 adopt path: 200 with password echo" "$(has "$ADOPT" '"password"')"

# The enc-URL install gate works for the fresh account (the r10-restored gate).
CODE=$(code "$BASE/stremio/$UUID/manifest.json")
[ "$CODE" = "200" ] && ck "enc-URL manifest gate: 200 (got $CODE)" 1 || ck "enc-URL manifest gate: 200 (got $CODE)" 0

# A save through the adopted password reaches the same row (dashboard→app sync).
UPD=$(curl -s --max-time 90 -X POST "$BASE/api/config/update" -H 'Content-Type: application/json' \
  -d "{\"uuid\":\"$UUID\",\"password\":\"$PW\",\"config\":{\"sub_langs_primary\":\"en,ja\",\"sub_langs_secondary\":\"ko\",\"sub_dual\":\"on\",\"subsource_api_key\":\"testkey_ss_abcdef123456\",\"jimaku_api_key\":\"testkey_jm_abcdef123456\",\"cinewave\":\"on\"}}")
ck "save via password: /api/config/update accepted" "$(has "$UPD" '("ok":true|configVersion)')"

# Tampered credential still rejected (security unchanged).
TAMPER=$(curl -s --max-time 90 -X POST "$BASE/api/config/adopt" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"encryptedPassword\":\"PHX1.definitely_wrong_garbage\"}")
ck "tampered PHX1 credential rejected" "$(has "$TAMPER" '(does not match|invalid|Forbidden)')"

DEL=$(curl -s --max-time 90 -X DELETE "$BASE/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
ck "scratch account deleted (password-verified)" "$(has "$DEL" '("ok":true|success|deleted)')"

echo "r11 prod verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
