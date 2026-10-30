#!/usr/bin/env bash
# Task 285 r4 PRODUCTION verify — everything measured live on Render.
set -u
BASE="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }

# 1. Version + assets
curl -sf "$BASE/manifest.json" | grep -q '"version": *"1.9.34"' && ok "prod manifest 1.9.34" || bad "prod manifest version"
curl -s "$BASE/public/configure.js?v=215" > /tmp/pv_configure.js
grep -q "fetchResilient" /tmp/pv_configure.js && grep -q "WAKE_RETRY_STATUS" /tmp/pv_configure.js && ok "prod configure.js v=215 carries fetchResilient" || bad "prod configure.js r4 markers"
curl -s "$BASE/configure" | grep -q "configure.js?v=215" && ok "prod html serves v=215" || bad "prod html buster"
curl -s "$BASE/public/configure.css?v=172" | grep -q -- "--warn:" && ok "prod css carries --warn" || bad "prod css --warn"

# 2. Fresh scratch account: save → echo
SAVE=$(curl -s -X POST -H 'Content-Type: application/json' -d '{
  "config": {
    "subsource_api_key": "sk_b88ab8364b74bb18b61ea0fa1dcbe0d74a",
    "subdl_api_key": "9FGtT1tQMroz87mUBip1HxuvWIm18EpZ",
    "wyzie_api_key": "wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w",
    "sub_langs_primary": "en",
    "sub_langs_secondary": "ko",
    "sub_dual": "on"
  },
  "password": "scratch-test-pw-285x"
}' "$BASE/api/config/save")
UUID=$(echo "$SAVE" | python3 -c "import json,sys; print(json.load(sys.stdin).get('userUUID',''))")
echo "$SAVE" | python3 -c "
import json,sys
j = json.load(sys.stdin)
ss = j.get('subtitleState') or {}
assert j.get('success') is True and ss.get('keys') == 3 and ss.get('primary') == ['en'] and ss.get('secondary') == ['ko'] and ss.get('dual') is True, j
" && ok "prod save echoes subtitleState (keys=3, en, ko, dual) uuid=$UUID" || bad "prod save echo"

# 3. /subtitles under the scratch account → dual tracks
H=$(curl -s -D - -o /tmp/pv_subs.json --max-time 90 "$BASE/stremio/$UUID/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "$H" | grep -q "keys=3; primary=1; secondary=1; dual=1" && ok "prod debug header: $H" || bad "prod debug header: $H"
python3 -c "
import json
d = json.load(open('/tmp/pv_subs.json'))
subs = d.get('subtitles', [])
dual = [s for s in subs if '+' in str(s.get('lang','')) or 'Dual' in str(s.get('label',''))]
assert dual, 'no dual tracks in /subtitles'
print('dual track:', dual[0].get('lang'), '|', dual[0].get('label'))
" && ok "prod /subtitles carries labeled Dual track" || bad "prod /subtitles dual"

# 4. /stream attached dual track → VTT materializes
curl -s --max-time 120 -o /tmp/pv_stream.json "$BASE/stremio/$UUID/stream/movie/tt1375666.json"
DUAL_URL=$(python3 -c "
import json
d = json.load(open('/tmp/pv_stream.json'))
for s in d.get('streams', []):
    for t in s.get('subtitles', []):
        if 'Dual' in (t.get('label') or ''): print(t['url']); raise SystemExit
" 2>/dev/null)
[ -n "$DUAL_URL" ] && ok "prod stream cards carry the Dual track" || bad "prod stream dual track"
if [ -n "$DUAL_URL" ]; then
  curl -s --max-time 60 -o /tmp/pv_dual.vtt "$DUAL_URL"
  SIZE=$(wc -c < /tmp/pv_dual.vtt)
  head -c 400 /tmp/pv_dual.vtt | grep -q "WEBVTT" && python3 -c "
vtt = open('/tmp/pv_dual.vtt', encoding='utf-8', errors='replace').read()
assert '날 죽이러 왔나?' in vtt or '›' in vtt, 'no secondary line in vtt'
print('dual VTT materialized:', len(vtt.encode()) , 'bytes, secondary cues present')
" && ok "prod dual VTT materializes with secondary language" || bad "prod dual VTT"
else
  bad "prod dual VTT (no url)"
fi

# 5. UPDATE echo reflects changed bytes (drop keys, dual off)
UPD=$(curl -s -X PUT -H 'Content-Type: application/json' -d '{
  "config": { "sub_langs_primary": "en" },
  "password": "scratch-test-pw-285x"
}' "$BASE/api/config/update/$UUID")
echo "$UPD" | python3 -c "
import json,sys
j = json.load(sys.stdin)
ss = j.get('subtitleState') or {}
assert j.get('success') is True and ss.get('keys') == 0 and ss.get('dual') is False and ss.get('primary') == ['en'], j
" && ok "prod update echo reflects changed bytes (keys=0, dual off)" || bad "prod update echo"

# 6. User's real account state (informational)
H2=$(curl -s -D - -o /dev/null --max-time 60 "$BASE/stremio/a75ec923-302e-4c7e-9342-c6db5c18cd1c/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "INFO: user's account debug header: $H2"

# 7. CLEANUP — blank BOTH scratch accounts (strip the user's real keys from test rows)
B1=$(curl -s -X PUT -H 'Content-Type: application/json' -d '{"config": {}, "password": "scratch-test-pw-285x"}' "$BASE/api/config/update/$UUID" | python3 -c "import json,sys; j=json.load(sys.stdin); print('clean' if j.get('success') else 'fail')")
B2=$(curl -s -X PUT -H 'Content-Type: application/json' -d '{"config": {}, "password": "scratch-test-pw-285x"}' "$BASE/api/config/update/a9babf90-13da-4984-b806-d5b47dde4926" | python3 -c "import json,sys; j=json.load(sys.stdin); print('clean' if j.get('success') else 'fail')")
[ "$B1" = "clean" ] && [ "$B2" = "clean" ] && ok "both scratch accounts blanked (user keys removed from test rows)" || bad "scratch cleanup ($B1/$B2)"

echo ""
echo "== r4 PROD verify: $PASS passed, $FAIL failed =="
exit $FAIL
