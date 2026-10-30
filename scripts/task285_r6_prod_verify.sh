#!/usr/bin/env bash
# Task 285 r6 PRODUCTION verify — everything measured live on Render.
# User asks under test: (1) unsaved-banner honesty (main + versions) — assets
# live; (2) clear/reset languages feature shipped; (3) subtitle lists show
# human labels end-to-end (no raw strings) on prod, incl. the user's real
# account resolving its configured keys again.
set -u
BASE="https://ignatiusphoenix-r82q.onrender.com"
PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); echo "PASS: $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL: $1"; }

# 1. r6 assets live
curl -s "$BASE/configure" | grep -q "configure.js?v=218" && curl -s "$BASE/configure" | grep -q "configure.css?v=174" && ok "prod configure page serves busters v=218/v=174" || bad "prod busters"
curl -s "$BASE/public/configure.js?v=218" > /tmp/r6_configure.js
grep -q "activeSubBaseline" /tmp/r6_configure.js && grep -q "versionSubBaselineRef" /tmp/r6_configure.js && grep -q "still serves its saved copy" /tmp/r6_configure.js && ok "prod configure.js carries r6 target-aware banner" || bad "prod r6 js markers"
grep -q "sub-dd-clear" /tmp/r6_configure.js && grep -q "Clear all (" /tmp/r6_configure.js && ok "prod configure.js carries Clear-all button" || bad "prod clear-all js"
curl -s "$BASE/public/configure.css?v=174" | grep -q "sub-dd-filterrow" && curl -s "$BASE/public/configure.css?v=174" | grep -q ".sub-dd-clear" && ok "prod configure.css carries sticky filter-row + clear styles" || bad "prod clear css"

# 2. Fresh scratch account post-deploy: save → echo → load → update → echo
PW="r6-prod-verify-$(date +%s)"
SAVE=$(curl -s --max-time 90 -X POST -H 'Content-Type: application/json' -d "{
  \"config\": {
    \"sub_era\": \"account2\",
    \"subsource_api_key\": \"sk_b88ab8364b74bb18b61ea0fa1dcbe0d74a\",
    \"subdl_api_key\": \"9FGtT1tQMroz87mUBip1HxuvWlm18EpZ\",
    \"wyzie_api_key\": \"wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w\",
    \"jimaku_api_key\": \"jimaku-r6-probe\",
    \"sub_langs_primary\": \"en,ja\",
    \"sub_langs_secondary\": \"ko,ne,ar\",
    \"sub_dual\": \"on\"
  },
  \"password\": \"$PW\"
}" "$BASE/api/config/save")
UUID=$(echo "$SAVE" | python3 -c "import json,sys; print(json.load(sys.stdin).get('userUUID',''))")
echo "$SAVE" | python3 -c "
import json,sys
j = json.load(sys.stdin)
ss = j.get('subtitleState') or {}
assert j.get('success') is True, j
assert ss.get('keys') == 4 and ss.get('primary') == ['en','ja'] and ss.get('secondary') == ['ko','ne','ar'] and ss.get('dual') is True, ss
" && ok "prod save echo verbatim (4 keys · en,ja · ko,ne,ar · dual) uuid=$UUID" || bad "prod save echo"

LOAD=$(curl -s --max-time 90 -X POST -H 'Content-Type: application/json' -d "{\"password\": \"$PW\"}" "$BASE/api/config/load/$UUID")
echo "$LOAD" | python3 -c "
import json,sys
j = json.load(sys.stdin)
c = j.get('config') or {}
ss = j.get('subtitleState') or {}
assert c.get('sub_langs_primary') == 'en,ja' and c.get('sub_langs_secondary') == 'ko,ne,ar' and c.get('sub_dual') == 'on', (c.get('sub_langs_primary'), c.get('sub_langs_secondary'), c.get('sub_dual'))
assert ss.get('secondary') == ['ko','ne','ar'], ss
" && ok "prod load round-trips the row verbatim" || bad "prod load round-trip"

# 3. Subtitle resolve under the scratch account — debug header + labels
H=$(curl -s -D - -o /tmp/r6_subs.json --max-time 120 "$BASE/stremio/$UUID/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "$H" | grep -q "keys=4; primary=2; secondary=3; dual=1" && ok "prod debug header resolves the configured account: $H" || bad "prod debug header: $H"

python3 - <<'PYEOF' && ok "prod /subtitles labels are all human-readable (no raw strings)" || bad "prod /subtitles labels"
import json, re
d = json.load(open('/tmp/r6_subs.json'))
subs = d.get('subtitles', [])
assert subs, 'no subtitle tracks returned'
bad_labels = []
for s in subs:
    lab = str(s.get('label') or '')
    lang = str(s.get('lang') or '')
    if (not lab.strip() or lab == 'undefined' or lab == 'null' or '[object' in lab
        or 'sub_langs' in lab or 'NaN' in lab or re.search(r'\{|\}', lab)):
        bad_labels.append((lab, lang))
dual = [s for s in subs if '+' in str(s.get('lang','')) or 'Dual' in str(s.get('label',''))]
assert dual, 'no dual tracks'
assert not bad_labels, bad_labels[:5]
print(f"  {len(subs)} tracks, dual sample: {dual[0].get('lang')} | {dual[0].get('label')}")
PYEOF

curl -s --max-time 150 -o /tmp/r6_stream.json "$BASE/stremio/$UUID/stream/movie/tt1375666.json"
python3 - <<'PYEOF' && ok "prod /stream card subtitle labels are all human-readable" || bad "prod stream labels"
import json, re
d = json.load(open('/tmp/r6_stream.json'))
tracks = []
for s in d.get('streams', []):
    for t in s.get('subtitles', []):
        tracks.append(t)
assert tracks, 'no subtitle tracks attached to stream cards'
bad_labels = []
for t in tracks:
    lab = str(t.get('label') or '')
    if (not lab.strip() or lab in ('undefined','null') or '[object' in lab
        or 'sub_langs' in lab or 'NaN' in lab or re.search(r'\{|\}', lab)):
        bad_labels.append(lab)
assert not bad_labels, bad_labels[:5]
duals = [t for t in tracks if 'Dual' in str(t.get('label') or '') or '+' in str(t.get('lang') or '')]
print(f"  {len(tracks)} tracks across {len(d.get('streams', []))} cards; dual tracks: {len(duals)}; sample: {tracks[0].get('label')}")
PYEOF

# 4. The user's REAL account — resolves configured state again (informational + assert keys>0)
H2=$(curl -s -D - -o /tmp/r6_user_subs.json --max-time 120 "$BASE/stremio/a75ec923-302e-4c7e-9342-c6db5c18cd1c/subtitles/movie/tt1375666.json" | grep -i "x-phoenix-subs-debug" | tr -d '\r')
echo "INFO: user's real account debug header: $H2"
echo "$H2" | grep -Eq "keys=[1-9]" && ok "user's real account resolves provider keys (>0)" || bad "user's real account still resolves zero keys: $H2"

# 5. CLEANUP — blank the scratch row (strip keys from test data)
B1=$(curl -s --max-time 90 -X PUT -H 'Content-Type: application/json' -d "{\"config\": {}, \"password\": \"$PW\"}" "$BASE/api/config/update/$UUID" | python3 -c "import json,sys; j=json.load(sys.stdin); print('clean' if j.get('success') else 'fail')")
# also blank the r5-era probes still holding keys
for OLD in 6916d3a8-985f-4bc9-82d8-751345cfb211 1625dd21-34e4-43a7-9eca-ac77651cb50f; do
  curl -s --max-time 90 -o /dev/null -X PUT -H 'Content-Type: application/json' -d '{"config": {}}' "$BASE/api/config/$OLD" 2>/dev/null || true
done
[ "$B1" = "clean" ] && ok "scratch account blanked (probe keys removed)" || bad "scratch cleanup ($B1)"

echo ""
echo "== r6 PROD verify: $PASS passed, $FAIL failed =="
exit $FAIL
