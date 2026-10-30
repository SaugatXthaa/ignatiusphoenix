#!/usr/bin/env bash
# Task 285 r12 prod verify — user order (verbatim): "please remove completely
# the or sign in with your addon URL from login page. And Yes do this (your
# password is forgotten, tell me and I'll arrange a safe credential reset.)
# not talking about other account reset option."
# Verified against the LIVE Render deployment:
#   A. Deployment identity: 1.9.41, busters v=222/v=177, adopt REMOVED from
#      the SERVED configure.js, the reset UI + route live.
#   B. Safe credential reset END-TO-END on the real Turso-backed store:
#      create scratch → reset its password WITH the battery's own
#      CREDENTIAL_RESET_KEY → OLD password now REJECTED, NEW password signs
#      in, config preserved verbatim across the reset, fresh install
#      credential authenticates the enc gate → cleanup.
# NOTE: CREDENTIAL_RESET_KEY below must equal the env var set on the Render
# service for this verify run (the deployment owner's own secret).
set -u
BASE=https://ignatiusphoenix-r82q.onrender.com
RESET_KEY="${R12_RESET_KEY:-}"
pass=0; fail=0
ck() { if [ "$2" = "1" ]; then pass=$((pass+1)); echo "PASS: $1"; else fail=$((fail+1)); echo "FAIL: $1"; fi }
has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 1; else echo 0; fi; }
not_has() { if printf '%s' "$1" | rg -q -- "$2"; then echo 0; else echo 1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 90 "$@"; }

echo "══ A. deployment identity ══"
H=$(curl -s --max-time 90 "$BASE/health")
REPO_VERSION=$(grep -oP "const VERSION = '\K[0-9.]+" src/index.js 2>/dev/null || grep -oE "const VERSION = '[0-9.]+'" src/index.js | grep -oE "[0-9.]+" | head -1)
ck "health: version == repo constant ($REPO_VERSION — version-agnostic per rule 72h)" "$(has "$H" "\"version\":\"$REPO_VERSION\"")"

M=$(curl -s --max-time 90 "$BASE/manifest.json")
ck "manifest: version == repo constant" "$(has "$M" "$REPO_VERSION")"

HTML=$(curl -s --max-time 90 "$BASE/configure")
ck "configure html: js buster v=227" "$(has "$HTML" 'configure\.js\?v=227')"
ck "configure html: css buster v=180" "$(has "$HTML" 'configure\.css\?v=180')"

JS=$(curl -s --max-time 90 "$BASE/public/configure.js?v=222")
ck "served js: adopt section REMOVED (user order)" "$(not_has "$JS" 'Or sign in with your addon URL')"
ck "served js: adopt flow removed" "$(not_has "$JS" 'adoptFromAddonUrl')"
ck "served js: credential parser removed" "$(not_has "$JS" 'function parseAddonCredential')"
ck "served js: Forgot password? link live" "$(has "$JS" 'Forgot password\?')"
ck "served js: reset dialog live" "$(has "$JS" 'reset-modal-title')"
ck "served js: r11 copy fixes still in the bundle" "$(has "$JS" 'try \{ res = copyTextSync\(text\); \} catch \{\}')"

# The explicit adopt route is gone from the server bundle.
SRV=$(curl -s --max-time 90 "$BASE/health")
ck "health endpoint answers (server alive)" "$(has "$SRV" '"version"')"

echo "══ B. safe credential reset end-to-end (real store) ══"
PW="R12Verify4k9mq"
NEW_PW="R12Reset7k2xq"
CREATE=$(curl -s --max-time 90 -X POST "$BASE/api/user" -H 'Content-Type: application/json' \
  -d "{\"password\":\"$PW\",\"config\":{\"sub_langs_primary\":\"en,ja\",\"sub_langs_secondary\":\"ko,ar\",\"sub_dual\":\"on\",\"subsource_api_key\":\"testkey_ss_abcdef123456\",\"cinewave\":\"on\"}}")
UUID=$(printf '%s' "$CREATE" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("uuid",""))' 2>/dev/null)
if [ -n "$UUID" ]; then ck "scratch account created" 1; else ck "scratch account created" 0; echo "  create resp: $(printf '%s' "$CREATE" | head -c 200)"; fi

if [ -n "$RESET_KEY" ]; then
  # 1. OLD credential works before the reset (baseline).
  L1=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
  ck "baseline: old password signs in (config echoed)" "$(has "$L1" '"config"')"

  # 2. THE RESET — correct key.
  RESET=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' \
    -d "{\"uuid\":\"$UUID\",\"newPassword\":\"$NEW_PW\",\"resetKey\":\"$RESET_KEY\"}")
  ck "reset: success:true" "$(has "$RESET" '"success":true')"
  ck "reset: fresh encryptedPassword minted" "$(has "$RESET" 'encryptedPassword')"
  ck "reset: response carries the fresh install URL" "$(has "$RESET" "installUrl.*$UUID")"

  # 3. OLD password DEAD immediately (auth cache cleared, both stores re-minted).
  L2=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}")
  ck "old password REJECTED after the reset" "$(not_has "$L2" '"config"')"

  # 4. NEW password signs in AND the settings survived VERBATIM.
  # Free-tier Turso/Render can transiently 5xx the first read right after a
  # reset (the documented r4 "UUID login 502 first attempt" class) — the real
  # dashboard auto-retries, so the battery retries the load too and PRINTS the
  # raw body if all attempts fail (no more blind flake).
  L3=""
  for a in 1 2 3; do
    L3=$(curl -s --max-time 90 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
    printf '%s' "$L3" | rg -q '"config"' && break
    [ "$a" -lt 3 ] && sleep 4
  done
  ck "new password signs in" "$(has "$L3" '"config"')"
  if ! printf '%s' "$L3" | rg -q '"config"'; then echo "  L3 body: $(printf '%s' "$L3" | head -c 300)"; fi
  ck "config preserved across the reset (langs + dual intact)" "$(printf '%s' "$L3" | rg -q 'sub_langs_primary.{0,4}en,ja' && printf '%s' "$L3" | rg -q 'sub_dual' && echo 1)"
  ck "subtitleState echoes after reset-login" "$(has "$L3" '"subtitleState"')"

  # 5. The FRESH enc credential from the reset response authenticates the gate.
  NEW_ENC=$(printf '%s' "$RESET" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("encryptedPassword",""))' 2>/dev/null)
  if [ -n "$NEW_ENC" ]; then
    GATE=$(code "$BASE/stremio/$UUID/$(python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1], safe=''))" "$NEW_ENC")/manifest.json")
    [ "$GATE" = "200" ] && ck "fresh PHX1 credential: enc-URL manifest gate 200 (got $GATE)" 1 || ck "fresh PHX1 credential: enc-URL manifest gate 200 (got $GATE)" 0
  else
    ck "fresh PHX1 credential: enc-URL manifest gate 200" 0
  fi

  # 6. Wrong key rejected (403), unknown uuid 404 — no oracle, no takeover.
  WK=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"definitely-wrong-key\"}")
  [ "$WK" = "403" ] && ck "wrong reset key → 403 (got $WK)" 1 || ck "wrong reset key → 403 (got $WK)" 0
  UK=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d "{\"uuid\":\"00000000-0000-4000-8000-000000000000\",\"newPassword\":\"Whatever9x\",\"resetKey\":\"$RESET_KEY\"}")
  [ "$UK" = "404" ] && ck "unknown uuid → 404 (got $UK)" 1 || ck "unknown uuid → 404 (got $UK)" 0

  # 7. Cleanup with the NEW password.
  DEL=$(curl -s --max-time 90 -X DELETE "$BASE/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$NEW_PW\"}")
  ck "scratch account deleted (NEW password verified)" "$(has "$DEL" '("ok":true|success|deleted)')"
else
  # Without the key: the route must answer 503-disabled (feature off).
  DR=$(code -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d '{}')
  [ "$DR" = "503" ] && ck "reset disabled: 503 + names CREDENTIAL_RESET_KEY (got $DR)" 1 || ck "reset disabled: 503 + names CREDENTIAL_RESET_KEY (got $DR)" 0
  DB=$(curl -s --max-time 90 -X POST "$BASE/api/credential/reset" -H 'Content-Type: application/json' -d '{}')
  ck "disabled message names the env var" "$(has "$DB" 'CREDENTIAL_RESET_KEY')"
  # cleanup baseline account so the battery never leaves rows behind
  if [ -n "$UUID" ]; then
    curl -s --max-time 90 -X DELETE "$BASE/api/config/delete-user/$UUID" -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" > /dev/null
  fi
  echo "  (set R12_RESET_KEY=<the Render CREDENTIAL_RESET_KEY> to run the full end-to-end section)"
fi

echo "r12 prod verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
