#!/usr/bin/env bash
# Task 235 e2e (local, no-db, SELF-BOOTED) — the client-side "activated version
# follows the saved draft" fix. The durable library-PUT half needs the Neon
# userStore, so it is proven by task235_browser_e2e.mjs (mocked network
# layer) and task235_prod_verify.sh (live Neon) — the Task 233/234
# convention. Local contract proven here:
#   1. the served bundle carries the Task 235 machinery (follow helpers,
#      hide publisher, configVersion rebase);
#   2. the version stream contract is UNCHANGED by the client edit: a
#      version store POST (what publishVersionFollow sends) still drives
#      the version addon's whitelist on the very next round — the healed
#      Test runs exactly its anime sources and NO off-list source appears;
#   3. the REAL stream route (what the app calls) stays clean post-heal —
#      zero cards on a movie round for an anime-only version (animeOnly
#      sources skip movies) and no cinewave-class card anywhere;
#   4. freshness regression (Task 239): the healed POST is post-save and
#      survives every later version-URL hit.
# Task 239: the account entry is seeded through the CONFIG_SYNC_FILE persist
# mechanism — the raw POST /api/config/<account-sid> route is blocked
# (object-level authz fix).
set -u
SELF_PORT="${T235_PORT:-7265}"
BASE="http://localhost:$SELF_PORT"
SYNC_FILE="$(mktemp -u /tmp/t235-sync.XXXXXX)"
LOG=/tmp/t235-server.log
CHILD_PID=""
boot_server() {
  PORT=$SELF_PORT CONFIG_SYNC_FILE="${1}" node src/index.js > "$LOG" 2>&1 &
  CHILD_PID=$!
  for _ in $(seq 1 80); do
    curl -sf "$BASE/health" > /dev/null 2>&1 && return 0
    sleep 0.5
  done
  echo "server failed to boot (see $LOG)"; exit 1
}
trap '[ -n "$CHILD_PID" ] && kill -9 "$CHILD_PID" 2>/dev/null; rm -f "$SYNC_FILE"' EXIT

U="235e0f11-22a2-4b33-8c44-d555e66677aa"
SID="u${U//-/}"
V_TEST="vtest235l11"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }
countCards() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(String(JSON.parse(d).streams.length))}catch{console.log('')}})"; }

boot_server ""
# 0) Health + bundle plumbing.
[ "$(curl -s "$BASE/health" --max-time 15 | jqf '.version')" = "1.8.4" ]; t $? "local boot serves 1.8.4"
html=$(curl -s "$BASE/configure" --max-time 15)
# Task 236: the buster is de-pinned (derive V from the served html) — the
# suite must survive future buster bumps without edits.
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a versioned bundle (got v=$V)"
[ "$(printf '%s' "$html" | grep -c "configure.js?v=$V")" -ge 1 ]; t $? "html bundle reference intact"
js=$(curl -s "$BASE/public/configure.js?v=$V" --max-time 15)
echo "$js" | grep -q "versionFollowArmed"; t $? "bundle carries the Task 236 follow arm gate"
echo "$js" | grep -q "draftSnapshotForActivatedVersion"; t $? "bundle carries the follow compare"
echo "$js" | grep -q "publishVersionFollow"; t $? "bundle carries the durable publisher"
echo "$js" | grep -q "versionFollowHideRef"; t $? "bundle carries the hide publisher"
echo "$js" | grep -q 'accountBaseRef.current = Number(j.configVersion)'; t $? "bundle carries the configVersion rebase (no 409 after library writes)"
echo "$js" | grep -q 'window.addEventListener("pagehide", publish)'; t $? "bundle wires the pagehide publish"
echo "$js" | grep -q 'if (follow) applyVersionFollow(follow);'; t $? "bundle wires both save paths to the follow"

# 1) Poisoned-library parity: seed the account entry with a POISONED Test
#    snapshot through the persist file (the server-side Save bridge's shape),
#    then heal it the way the fixed client does (version store POST with the
#    anime-only bytes) and prove the version addon follows immediately.
#    configVersion = 60s ago, the poisoned library embed rides at that same
#    moment; the heal POST below lands AFTER the save → fresh → permanent.
ALL_ON='"source_cinewave":"on","source_hdhub4uv2":"on","source_watchseries":"on","source_vegamovies":"on","source_anikage":"on","source_animo":"on","source_hianime":"on","res_1080":"on","max_timeout":6,"sync_id":"'"$V_TEST"'"'
T_SAVE=$(( $(date +%s) * 1000 - 60000 ))
cat > /tmp/task235_account.json <<EOF
{"sync_id":"$SID","res_1080":"on","max_timeout":45,"source_cinewave":"on","configVersion":$T_SAVE,
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{$ALL_ON}}],
 "activated_version_id":"$V_TEST"}
EOF
node -e "
const fs = require('fs');
const acc = JSON.parse(fs.readFileSync('/tmp/task235_account.json', 'utf8'));
fs.writeFileSync(process.argv[1], JSON.stringify({ savedAt: new Date().toISOString(), entries: [{ sid: acc.sync_id, config: acc, updatedAt: acc.configVersion }] }));
" "$SYNC_FILE"
kill -9 "$CHILD_PID" 2>/dev/null; wait "$CHILD_PID" 2>/dev/null; CHILD_PID=""
boot_server "$SYNC_FILE"

# 2) identity intact on the poisoned state (regression).
body=$(curl -s "$BASE/stremio/$U-$V_TEST/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$V_TEST" ]; t $? "version manifest id intact"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX Test" ]; t $? "version manifest name intact (PhoeniX Test)"

# 3) THE HEAL — publishVersionFollow's store POST; then the version addon
#    must run ONLY the healed whitelist.
HEAL='{"source_anikage":"on","source_animo":"on","source_hianime":"on","source_anikototv":"on","source_cinewave":"off","source_hdhub4uv2":"off","source_watchseries":"off","source_vegamovies":"off","res_1080":"on","max_timeout":5,"sync_id":"'"$V_TEST"'","auth_uuid":"'"$U"'","auth_password":"pw"}'
printf '%s' "$HEAL" > /tmp/task235_heal.json
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task235_heal.json "$BASE/api/config/$V_TEST" --max-time 15)
[ "$code" = "200" ]; t $? "heal: version store POST accepted (client parity + Task 242 auth) (got $code)"
dbg=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 150)
[ "$(printf '%s' "$dbg" | jqf '.sourceCount')" = "4" ]; t $? "healed version runs EXACTLY the 4 anime sources (got: $(printf '%s' "$dbg" | jqf '.sourceCount'))"
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "no cinewave in the healed version's timings"

# 4) the REAL stream route (what the app calls) stays clean post-heal.
real=$(curl -s "$BASE/stremio/$U-$V_TEST/stream/movie/tt1375666.json?cb=$RANDOM$RANDOM" --max-time 150)
ncards=$(printf '%s' "$real" | countCards)
[ "$ncards" = "0" ]; t $? "real stream route: anime-only version returns 0 movie cards (got: $ncards)"
printf '%s' "$real" | grep -qi "cinewave"; [ $? != "0" ]; t $? "real stream route: no cinewave anywhere in the payload"

# 5) Freshness regression (Task 239): the healed POST (post-save) must not be
#    clobbered by the stale library embed on any later version-URL hit.
sleep 1
dbg2=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=series&id=tt0903747:1:1" --max-time 150)
cnt2=$(printf '%s' "$dbg2" | jqf '.sourceCount')
[ "$cnt2" = "4" ]; t $? "post-heal series round still whitelist-locked (got: $cnt2)"

echo "task235_e2e: $pass pass / $fail fail"
[ "$fail" = "0" ]
