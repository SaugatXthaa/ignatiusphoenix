#!/usr/bin/env bash
# Task 239 prod verify — run against the live deploy.
#   PART 1 (the user's report): gear identity + the poisoned-store heal.
#   PART 2 (the security checklist): object-level authz, CSRF/same-origin,
#   tightened CORS, read-only CORS for the addon protocol.
# Self-cleaning: the probe account deletes itself via the Task 237 route.
set -u
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
PW="task239-verify-$(date +%s)-$RANDOM"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); echo "  ✓ $2"; else fail=$((fail+1)); echo "  ✗ $2${3:+ — $3}"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

echo "══ PART 0 — deploy identity ══"
[ "$(curl -s "$BASE/health" | jqf '.version')" = "1.8.4" ]; t $? "manifest serves 1.8.4 (the gear-identity refresh)"
V=$(curl -s "$BASE/configure" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ "$V" = "175" ]; t $? "bundle serves v=175 (got v=$V)"

echo "══ PART 1 — the config-version heal + gear identity ══"
# Probe account: main = 4 sources, library test = 4 anime (no cinewave),
# activated marker = aio — the user's exact shape.
ALL_ON=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).map(p=>'\\\"source_'+p.id+'\\\":\\\"on\\\"').join(','))}catch{console.log('')}})")
OFF_KEYS=$(curl -s "$BASE/sources.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).filter(p=>!['anikototv','animesdigital','itachi','reanime'].includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
V_TEST="v239pv$(date +%s)probe1"
UUID=$(node -e "
const cfg = { sync_id: 'u-main', max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}', $ALL_ON,
  local_versions: [ { id: process.argv[1], label: 'test', createdAt: new Date().toISOString(),
    config: { sync_id: process.argv[1], max_timeout: 8, formatter_name: '{stream.title}', formatter_description: '{stream.description}', source_anikototv:'on', source_animesdigital:'on', source_itachi:'on', source_reanime:'on', $OFF_KEYS, res_1080:'on' } } ],
  activated_version_id: 'u-main' };
fetch(process.argv[2] + '/api/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: cfg, password: process.argv[3] }) }).then(r => r.json()).then(j => console.log(j.userUUID || ''));
" "$V_TEST" "$BASE" "$PW")
[ -n "$UUID" ]; t $? "probe account created (uuid=${UUID:0:8}…)"
if [ -z "$UUID" ]; then echo "FATAL: no probe account"; exit 1; fi
ACC_SID="u${UUID//-/}"

# gear identity: the manifest the addon serves stamps ?version=&label=
GEAR=$(curl -s "$BASE/stremio/$UUID-$V_TEST/manifest.json" | jqf '.configURL')
printf '%s' "$GEAR" | grep -q "version=$V_TEST"; t $? "gear URL carries ?version=<id> (identity for the deep-link activation)"
printf '%s' "$GEAR" | grep -q "label=test"; t $? "gear URL carries &label=<slug>"

# POISON the version store exactly like the pre-238 era left it (all-on)
cat > /tmp/t239_poison.json <<EOF
{"sync_id":"$V_TEST","max_timeout":15,"formatter_name":"{stream.title}","formatter_description":"{stream.description}",$ALL_ON,"res_1080":"on"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/t239_poison.json "$BASE/api/config/$V_TEST")
[ "$code" = "200" ]; t $? "poison: version store entry overwritten all-on (pre-238 state) (got $code)"

# THE LEAK, reproduced: the test addon serves cinewave-class cards
CARDS=$(curl -s "$BASE/stremio/$UUID-$V_TEST/stream/movie/tt32338669:1:1.json" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const s=JSON.parse(d).streams||[];console.log(String(s.length)+' '+String(s.filter(x=>/cinewave/i.test((x.title||'')+(x.description||''))).length))}catch{console.log('0 0')}})")
NCARDS=${CARDS%% *}; NCW=${CARDS##* }
[ "$NCW" != "0" ]; t $? "LEAK REPRODUCED: poisoned store → cinewave cards on the test addon (cards=$NCARDS cinewave=$NCW)"

# THE HEAL through the user's own gesture: Save Configuration parity — a
# second account save with the SAME healthy library (configVersion bumps past
# the poison; the write-path bridge converges the version store).
HEAL=$(node -e "
const cfg = { sync_id: 'u-main', max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}', $ALL_ON,
  local_versions: [ { id: process.argv[1], label: 'test', createdAt: new Date().toISOString(),
    config: { sync_id: process.argv[1], max_timeout: 8, formatter_name: '{stream.title}', formatter_description: '{stream.description}', source_anikototv:'on', source_animesdigital:'on', source_itachi:'on', source_reanime:'on', $OFF_KEYS, res_1080:'on' } } ] };
fetch(process.argv[2] + '/api/config/update/' + process.argv[3], { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: cfg, password: process.argv[4] }) }).then(r => r.json()).then(j => console.log(String(j.configVersion || '')));
" "$V_TEST" "$BASE" "$UUID" "$PW")
[ -n "$HEAL" ]; t $? "heal gesture: account save landed (configVersion=$HEAL)"

# …and the LOGIN path must KEEP it healed (absent-only + stale rule — no
# re-poisoning from the durable library copy, Task 238 contract preserved).
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/load/$UUID"
STORE_ON=$(curl -s "$BASE/api/config/$V_TEST" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const c=JSON.parse(d).config||{};console.log(String(Object.entries(c).filter(([k,v])=>k.startsWith('source_')&&v==='on').length))}catch{console.log('')}})")
[ "$STORE_ON" = "4" ]; t $? "store healed to the 4 configured anime sources after login (got on=$STORE_ON)"

# WYSIWYG: what the gear applies == what the addon serves.
dbg=$(curl -s "$BASE/stremio/$UUID-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 120)
[ "$(printf '%s' "$dbg" | jqf '.sourceCount')" = "4" ]; t $? "debug/stream runs exactly the 4 anime sources (got: $(printf '%s' "$dbg" | jqf '.sourceCount'))"
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "no cinewave anywhere in the healed timings"
CARDS2=$(curl -s "$BASE/stremio/$UUID-$V_TEST/stream/movie/tt32338669:1:1.json?cb=$RANDOM" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const s=JSON.parse(d).streams||[];console.log(String(s.filter(x=>/cinewave|4khdhub/i.test((x.title||'')+(x.description||''))).length))}catch{console.log('')}})")
[ "$CARDS2" = "0" ]; t $? "real stream route: zero cinewave/4khdhub cards after the heal (got: $CARDS2)"

echo "══ PART 2 — security checklist on live ══"
# broken object level authorization: the ACCOUNT segment is not raw-readable
# or raw-writable anymore (the uuid rides install URLs — not a credential)
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"evil":1}' "$BASE/api/config/$ACC_SID")
[ "$code" = "403" ]; t $? "POST account sid → 403 (BOLA fixed) (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/config/$ACC_SID")
[ "$code" = "403" ]; t $? "GET account sid → 403 (BOLA fixed) (got $code)"
# version + device segments stay public (capability-token model)
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/config/$V_TEST")
[ "$code" = "200" ]; t $? "GET version sid stays public (WYSIWYG read) (got $code)"

# CSRF: cross-site Origin is refused; non-JSON bodies are refused; same-origin passes
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -H 'Origin: https://evil.example' -d '{"config":{}}' "$BASE/api/config/save")
[ "$code" = "403" ]; t $? "cross-site Origin POST → 403 (CSRF blocked) (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: text/plain' -d 'x' "$BASE/api/config/save")
[ "$code" = "415" ]; t $? "non-JSON content-type POST → 415 (form-forgery dead) (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -H "Origin: $BASE" -d '{"config":{},"password":"x"}' "$BASE/api/config/save")
[ "$code" != "403" ] && [ "$code" != "415" ]; t $? "same-origin POST passes the guard (got $code — 400/401-class expected for bad creds)"

# tightened CORS: writes are not CORS-approved anymore; reads stay open (Stremio Web)
PREFLIGHT=$(curl -s -i -X OPTIONS -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' "$BASE/api/config/save" | tr -d '\r')
printf '%s' "$PREFLIGHT" | grep -qi 'access-control-allow-methods.*POST'; [ $? != "0" ]; t $? "CORS preflight no longer approves POST (writes are same-origin only)"
ACAO=$(curl -s -i -H 'Origin: https://web.stremio.com' "$BASE/manifest.json" | tr -d '\r' | grep -i '^access-control-allow-origin' | head -1)
printf '%s' "$ACAO" | grep -qi '*'; t $? "addon resources stay cross-origin readable for Stremio Web ($ACAO)"

# SSRF guard from Task 237 still armed
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/proxy-config?url=http://169.254.169.254/latest/meta-data/")
[ "$code" = "400" ]; t $? "proxy-config still blocks the cloud-metadata IP (got $code)"

echo "══ cleanup ══"
DCODE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$UUID")
[ "$DCODE" = "200" ]; t $? "probe account deleted (self-cleaning) (got $DCODE)"
if [ "$DCODE" != "200" ]; then
  sleep 3
  DCODE=$(curl -s -o /dev/null -w "%{http_code}" -X DELETE -H 'Content-Type: application/json' -d "{\"password\":\"$PW\"}" "$BASE/api/config/delete-user/$UUID")
  echo "  retry delete: $DCODE"
  curl -s -o /dev/null -X DELETE "$BASE/api/config/$V_TEST"
fi

echo ""
echo "══ task239_prod_verify: $pass pass / $fail fail ══"
[ "$fail" = "0" ]
