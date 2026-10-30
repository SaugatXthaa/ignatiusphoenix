#!/bin/bash
# Task 285 r7 PROD verify: the split-brain cure, end to end on the live server
BASE="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }

echo "=== 0. deployed build ==="
V=$(curl -s --max-time 30 "$BASE/api/status" | python3 -c "import json,sys;print(json.load(sys.stdin).get('version',''))")
[ "$V" = "1.9.36" ] && ok "prod serves 1.9.36" || bad "prod version: $V"
curl -s --max-time 30 "$BASE/" | grep -q "configure.js?v=220" && ok "dashboard html carries v=220" || bad "buster v=220"
curl -s --max-time 30 "$BASE/public/configure.js?v=220" | grep -q "adoptFromAddonUrl" && ok "served configure.js carries the adopt flow" || bad "adopt flow not served"
curl -s --max-time 30 "$BASE/public/configure.js?v=220" | grep -q "parseAddonCredential" && ok "served configure.js carries the credential parser" || bad "parser not served"

echo "=== 1. compact account: create WITH subtitle config ==="
CREATE=$(curl -s --max-time 60 -X POST "$BASE/api/user" -H 'Content-Type: application/json' -d '{"password":"AdoptTest7x9q","config":{"sub_langs_primary":"en,ja","sub_langs_secondary":"ko,ar","sub_dual":"on","subsource_api_key":"testkey_ss_abcdef123456","jimaku_api_key":"testkey_jm_abcdef123456","cinewave":"on"}}')
UUID=$(echo "$CREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('uuid',''))")
ENC=$(echo "$CREATE" | python3 -c "import json,sys;print(json.load(sys.stdin).get('encryptedPassword',''))")
[ -n "$UUID" ] && [ -n "$ENC" ] && ok "compact account created ($UUID)" || bad "creation failed: $CREATE"

echo "=== 2. bare-uuid URL resolves the config NOW (mirror-at-birth / rehydrate fallback) ==="
H=$(curl -s -D - -o /dev/null --max-time 120 "$BASE/stremio/$UUID/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "  $H"
echo "$H" | grep -Eq "keys=2" && ok "bare-uuid resolves keys=2" || bad "bare-uuid still zero: $H"
echo "$H" | grep -Eq "primary=2" && ok "bare-uuid resolves primary=2" || bad "primary zero: $H"
echo "$H" | grep -Eq "secondary=2" && ok "bare-uuid resolves secondary=2" || bad "secondary zero: $H"
echo "$H" | grep -Eq "dual=1" && ok "bare-uuid resolves dual=1" || bad "dual zero: $H"

echo "=== 3. dashboard login (load) NOW works for the compact account ==="
LOAD=$(curl -s --max-time 60 -X POST "$BASE/api/config/load/$UUID" -H 'Content-Type: application/json' -d '{"password":"AdoptTest7x9q"}')
echo "$LOAD" | python3 -c "import json,sys;j=json.load(sys.stdin);ss=j.get('subtitleState') or {};exit(0 if j.get('success') and ss.get('keys')==2 and ss.get('dual') else 1)" \
  && ok "load: success + subtitleState keys=2 dual=on" || bad "load failed: $(echo $LOAD | head -c 200)"

echo "=== 4. adopt with the addon URL credential ==="
ADOPT=$(curl -s --max-time 60 -X POST "$BASE/api/config/adopt" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"encryptedPassword\":\"$ENC\"}")
echo "$ADOPT" | python3 -c "import json,sys;j=json.load(sys.stdin);exit(0 if j.get('success') and j.get('password') and j.get('subtitleState',{}).get('keys')==2 else 1)" \
  && ok "adopt: success + password echo + subtitleState" || bad "adopt failed: $(echo $ADOPT | head -c 300)"
ADOPT_UP=$(echo "$ADOPT" | python3 -c "import json,sys;print(json.load(sys.stdin).get('upgraded'))")
echo "  (upgraded=$ADOPT_UP — false when mirror-at-birth already made the v2 row)"

echo "=== 5. save via the adopted password → enc URL serves the NEW config ==="
UP=$(curl -s --max-time 60 -X PUT "$BASE/api/config/update/$UUID" -H 'Content-Type: application/json' -d '{"config":{"sub_langs_primary":"en,de","sub_langs_secondary":"it,ne","sub_dual":"on","subsource_api_key":"testkey_ss_abcdef123456","wyzie_api_key":"free_wyzie_key","cinewave":"on"},"password":"AdoptTest7x9q"}')
echo "$UP" | python3 -c "import json,sys;j=json.load(sys.stdin);ss=j.get('subtitleState') or {};exit(0 if j.get('success') and ss.get('primary')==['en','de'] and ss.get('secondary')==['it','ne'] else 1)" \
  && ok "update echo: primary en,de · secondary it,ne" || bad "update failed: $(echo $UP | head -c 200)"
H2=$(curl -s -D - -o /dev/null --max-time 120 "$BASE/stremio/$UUID/$ENC/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "  $H2"
echo "$H2" | grep -Eq "keys=2" && ok "enc URL now serves the UPDATED key set (canonical read)" || bad "enc URL stale: $H2"
H3=$(curl -s -D - -o /dev/null --max-time 120 "$BASE/stremio/$UUID/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "$H3" | grep -Eq "keys=2" && ok "bare URL also serves the updated config" || bad "bare URL stale: $H3"

echo "=== 6. store health: split-brain visibility ==="
HEALTH=$(curl -s --max-time 30 "$BASE/debug/userstore")
echo "$HEALTH" | python3 -c "import json,sys;j=json.load(sys.stdin);assert j.get('connected') and j.get('accountsMirrored') is not None" \
  && echo "  $(echo $HEALTH | python3 -c "import json,sys;j=json.load(sys.stdin);print('users(v2):',j['users'],'| compact:',j['accounts'],'| mirrored:',j['accountsMirrored'])")" \
  && ok "health reports accountsMirrored" || bad "health: $HEALTH"

echo "=== 7. wrong credential is still rejected ==="
curl -s --max-time 60 -X POST "$BASE/api/config/adopt" -H 'Content-Type: application/json' -d "{\"uuid\":\"$UUID\",\"encryptedPassword\":\"PHX1.definitely_wrong_garbage\"}" | grep -q "does not match" \
  && ok "adopt rejects a tampered credential" || bad "adopt accepted garbage"

echo ""
echo "== r7 PROD verify: $PASS passed, $FAIL failed =="
exit $FAIL
