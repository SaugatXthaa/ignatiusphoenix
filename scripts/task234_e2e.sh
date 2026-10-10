#!/usr/bin/env bash
# Task 234 e2e (local, no-db, SELF-BOOTED) — /debug/stream source-whitelist
# honesty + the store-level version contract. The AUTHED library-PUT bridge
# (the root cause fix) needs the Neon userStore, so it is proven by
# scripts/task234_prod_verify.sh against the deployed instance — same
# convention as Task 233 (task233_prod_verify).
# Local contract proven here:
#   1. version identity resolves through the STORE-seeded account entry
#      (Save-Configuration parity) — manifest id/name/configURL intact;
#   2. /debug/stream honors the SOURCE WHITELIST: the TEST version (3 anime
#      on) runs exactly 3 sources, the AIO version its 4, and a generic
#      unconfigured probe stays fail-open (full registry) — pre-fix the debug
#      route ran the full registry for EVERY install;
#   3. no leaked (off-list) source appears in the version timings;
#   4. FRESHNESS regression (Task 239 rule): a fresher dashboard POST survives;
#   5. never-404 alias + configure shells;
#   6. auth routes on a no-db boot degrade to the documented 503.
# Task 239: the account entry is seeded through the CONFIG_SYNC_FILE persist
# mechanism (how a real instance revives its store) — the raw POST
# /api/config/<account-sid> route is blocked (object-level authz fix).
set -u
SELF_PORT="${T234_PORT:-7264}"
BASE="http://localhost:$SELF_PORT"
SYNC_FILE="$(mktemp -u /tmp/t234-sync.XXXXXX)"
LOG=/tmp/t234-server.log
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

U="234e0f11-22a2-4b33-8c44-d555e66677aa"
SID="u${U//-/}"
V_TEST="vtest234l11"
V_AIO="vaio234l11"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }

# boot #1 — registry only (the seed embeds explicit off-keys per registry id)
boot_server ""
ANIME_ON='"source_anikage":"on","source_animo":"on","source_hianime":"on"'
ANIME_OFF='"source_cinewave":"off","source_hdhub4uv2":"off","source_watchseries":"off","source_vegamovies":"off","source_vidfast":"off","source_movieshuntv2":"off"'
# Task 236 drift guard: the registry grows (new sources fail-open ON for
# snapshots that predate them — the DESIGNED absent=fail-open contract), so a
# fixed off-list slowly leaks new sources into the whitelist count. Build the
# off-keys for every CURRENT registry source that is not whitelisted — the
# exact shape a real post-Task-168 save emits (buildConfig writes explicit
# offs for every provider).
ALL_OFF=$(curl -s "$BASE/sources.json" --max-time 15 | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const on=['anikage','animo','hianime'];try{console.log(JSON.parse(d).filter(p=>!on.includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
ALL_OFF_AIO=$(curl -s "$BASE/sources.json" --max-time 15 | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{const on=['cinewave','anikage','animo','hianime'];try{console.log(JSON.parse(d).filter(p=>!on.includes(p.id)).map(p=>'\\\"source_'+p.id+'\\\":\\\"off\\\"').join(','))}catch{console.log('')}})")
kill -9 "$CHILD_PID" 2>/dev/null; wait "$CHILD_PID" 2>/dev/null; CHILD_PID=""

# 0) Seed the ACCOUNT entry through the persist file (the exact bridge a Save
#    Configuration performs server-side) with an epoch configVersion 60s in
#    the past — the Task 239 heal can then only touch PRE-save entries, and
#    the version entries the middleware seeds are all post-save (fresh).
cat > /tmp/task234_account.json <<EOF
{"sync_id":"$SID","res_1080":"on","max_timeout":45,
 "source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on",
 "configVersion":$(( $(date +%s) * 1000 - 60000 )),
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{$ANIME_ON,$ANIME_OFF,$ALL_OFF,"res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}},
  {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on",$ALL_OFF_AIO,"res_1080":"on","max_timeout":6,"sync_id":"$V_AIO"}}],
 "activated_version_id":"$V_AIO"}
EOF
node -e "
const fs = require('fs');
const acc = JSON.parse(fs.readFileSync('/tmp/task234_account.json', 'utf8'));
fs.writeFileSync(process.argv[1], JSON.stringify({ savedAt: new Date().toISOString(), entries: [{ sid: acc.sync_id, config: acc, updatedAt: acc.configVersion }] }));
" "$SYNC_FILE"

boot_server "$SYNC_FILE"

# 0b) Health.
[ "$(curl -s "$BASE/health" --max-time 15 | jqf '.version')" = "1.8.4" ]; t $? "local boot serves 1.8.4"

# 1) Version identity through the store-seeded account (Task 231/232/233 regression).
body=$(curl -s "$BASE/stremio/$U-$V_TEST/manifest.json" --max-time 15)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$V_TEST" ]; t $? "TEST manifest keeps its distinct id (got: $(printf '%s' "$body" | jqf '.id'))"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX Test" ]; t $? "TEST manifest name (got: $(printf '%s' "$body" | jqf '.name'))"
printf '%s' "$body" | jqf '.configURL' | grep -q "configure?version=$V_TEST"; t $? "gear link carries ?version="

# 2) THE CORE (local half): debug/stream honors the SOURCE WHITELIST.
dbg=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 90)
[ "$(printf '%s' "$dbg" | jqf '.sourceCount')" = "3" ]; t $? "TEST version debug/stream runs ONLY the 3 anime sources (got: $(printf '%s' "$dbg" | jqf '.sourceCount'))"
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "no cinewave in the TEST timings (whitelist enforced)"
printf '%s' "$dbg" | grep -q '"id":"watchseries"'; [ $? != "0" ]; t $? "no watchseries in the TEST timings"
dbg2=$(curl -s "$BASE/stremio/$U-$V_AIO/debug/stream?type=movie&id=tt1375666" --max-time 90)
[ "$(printf '%s' "$dbg2" | jqf '.sourceCount')" = "4" ]; t $? "AIO version debug/stream runs its 4 whitelisted sources (got: $(printf '%s' "$dbg2" | jqf '.sourceCount'))"

# 3) The s-form equivalent (what versionInstallMiddleware rewrites to).
dbg3=$(curl -s "$BASE/s$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 90)
[ "$(printf '%s' "$dbg3" | jqf '.sourceCount')" = "3" ]; t $? "s-form debug/stream honors the same whitelist (got: $(printf '%s' "$dbg3" | jqf '.sourceCount'))"

# 4) FRESHNESS regression (Task 239): a fresher dashboard POST survives a
#    version-URL hit (the account's older library copy never clobbers it).
cat > /tmp/task234_fresher.json <<EOF
{"source_anikage":"on","source_animo":"on","source_hianime":"on","source_movix":"on","source_animekai":"on","source_cinewave":"off","source_hdhub4uv2":"off","source_watchseries":"off","source_vegamovies":"off","source_vidfast":"off","source_movieshuntv2":"off","res_1080":"on","max_timeout":5,"sync_id":"$V_TEST","auth_uuid":"$U","auth_password":"pw"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task234_fresher.json "$BASE/api/config/$V_TEST" --max-time 15)
[ "$code" = "200" ]; t $? "fresher dashboard POST (5 on) (got $code)"
dbg4=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 90)
[ "$(printf '%s' "$dbg4" | jqf '.sourceCount')" = "5" ]; t $? "fresher store POST survives the version hit (Task 239 freshness kept) (got: $(printf '%s' "$dbg4" | jqf '.sourceCount'))"

# 5) Generic unconfigured probe stays fail-open (full registry).
dbg5=$(curl -s "$BASE/debug/stream?type=series&id=tt9334494:1:1" --max-time 120)
n=$(printf '%s' "$dbg5" | jqf '.sourceCount'); case "$n" in ''|0) t 1 "generic debug/stream stays full-registry (got: $n)";; *) t 0 "generic debug/stream stays full-registry (ran $n sources)";; esac

# 6) Never-404 alias + configure shells.
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-unknown234slug/manifest.json" --max-time 15)
[ "$code" = "200" ]; t $? "unknown slug aliases, never 404 (got $code)"
c1=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-$V_TEST/configure" --max-time 15)
[ "$c1" = "200" ]; t $? "version configure shell 200 (got $c1)"
c2=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U/configure?version=$V_TEST" --max-time 15)
[ "$c2" = "200" ]; t $? "main configure deep link with ?version= 200 (got $c2)"

# 7) No-db boot: auth routes degrade to the documented 503 (library PUT bridge
#    itself is prod-verified).
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' -d '{"password":"x","local_versions":[]}' "$BASE/api/config/library/$U" --max-time 15)
[ "$code" = "503" ]; t $? "no-db boot: library PUT degrades to 503 (got $code)"

echo "task234_e2e: $pass pass / $fail fail"
[ "$fail" = "0" ]
