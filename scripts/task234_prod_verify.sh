#!/usr/bin/env bash
# Task 234 prod verify — the version-config CONSISTENCY bridge on the LIVE
# instance (Neon userStore answers, same-to-same with the user's account):
#   1. THE ROOT CAUSE, REVERSED on prod: plant the pre-fix divergence (store
#      sid holds a WRONG all-on snapshot), then a library PUT carrying the
#      correct anime-only copy — the bridge must converge the store to the
#      library bytes (GET /api/config/<vid>);
#   2. the version's own stream resolution follows the bridged snapshot
#      (debug/stream on the version URL runs ONLY the anime sources);
#   3. an UPDATED library snapshot reaches the streams with no re-add;
#   4. full Save Configuration bridges too;
#   5. /api/config/load re-warms (login parity);
#   6. stored settings preserved through library patches (Task 233 contract);
#   7. manifest identity/naming/gear link + never-404 alias + auth contract.
# Run: BASE=https://ignatiusphoenix-r82q.onrender.com bash scripts/task234_prod_verify.sh
BASE="${BASE:-https://ignatiusphoenix-r82q.onrender.com}"
U="234e0f11-22a2-4b33-8c44-d555e66677aa"   # Task 234 synthetic probe account (public capability, NOT the user's)
PW="Tt234x-probe-pw"
SID="u${U//-/}"
V_TEST="vtest234p11"
V_AIO="vaio234p11"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }
jqf() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);console.log(String(eval('o'+process.argv[1])??''))}catch{console.log('')}})" "$1"; }
storeOn() { node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{const o=JSON.parse(d);const c=o.config||o;const n=Object.entries(c).filter(([k,x])=>k.startsWith('source_')&&x==='on').length;console.log(String(n))}catch{console.log('')}})"; }

ANIME_ON='"source_anikage":"on","source_animo":"on","source_hianime":"on"'
ANIME_OFF='"source_cinewave":"off","source_hdhub4uv2":"off","source_watchseries":"off","source_vegamovies":"off","source_vidfast":"off","source_movieshuntv2":"off"'

# 0) Release plumbing (bundle marker, version-agnostic — Task 136 doctrine).
html=$(curl -s "$BASE/configure" --max-time 25)
V=$(printf '%s' "$html" | grep -o 'configure.js?v=[0-9]*' | head -1 | cut -d= -f2)
[ -n "$V" ]; t $? "html references a bundle version (served v=$V)"

# 1) Seed the probe account (idempotent re-save): TEST=anime-only, AIO=all-on.
cat > /tmp/task234p_seed.json <<EOF
{"password":"$PW","userUUID":"$U","config":{"sync_id":"$SID","res_1080":"on","max_timeout":45,
 "source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on",
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{$ANIME_ON,$ANIME_OFF,"res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}},
  {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on","res_1080":"on","max_timeout":6,"sync_id":"$V_AIO"}}],
 "activated_version_id":"$V_AIO"}}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task234p_seed.json "$BASE/api/config/save" --max-time 60)
[ "$code" = "200" ]; t $? "seed probe account (got $code)"

# 2) Plant the pre-fix divergence: the store sid holds a WRONG all-on snapshot.
cat > /tmp/task234p_wrong.json <<EOF
{"source_anikage":"on","source_animo":"on","source_hianime":"on","source_cinewave":"on","source_hdhub4uv2":"on","source_watchseries":"on","res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task234p_wrong.json "$BASE/api/config/$V_TEST" --max-time 25)
[ "$code" = "200" ]; t $? "plant the divergence (store sid = all-on) (got $code)"
wrong=$(curl -s "$BASE/api/config/$V_TEST" --max-time 25 | storeOn)
[ "$wrong" = "6" ]; t $? "divergence planted (store=6 on) (got: $wrong)"

# 3) THE CORE: library PUT carries the CORRECT anime-only copy → the bridge
#    converges the store to the library bytes.
cat > /tmp/task234p_lib.json <<EOF
{"password":"$PW","local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{$ANIME_ON,$ANIME_OFF,"res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}},
  {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on","res_1080":"on","max_timeout":6,"sync_id":"$V_AIO"}}],
 "activated_version_id":"$V_AIO"}
EOF
lib=$(curl -s -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task234p_lib.json "$BASE/api/config/library/$U" --max-time 60)
echo "$lib" | jqf '.success' | grep -q true; t $? "library PUT accepted (got: $lib)"
bridged=$(curl -s "$BASE/api/config/$V_TEST" --max-time 25 | storeOn)
[ "$bridged" = "3" ]; t $? "BRIDGE CONVERGED the store to the library copy (3 anime) (got: $bridged)"

# 4) The version's stream resolution follows the bridged snapshot.
dbg=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 120)
[ "$(printf '%s' "$dbg" | jqf '.sourceCount')" = "3" ]; t $? "version debug/stream runs ONLY the 3 anime sources (got: $(printf '%s' "$dbg" | jqf '.sourceCount'))"
printf '%s' "$dbg" | grep -q '"id":"cinewave"'; [ $? != "0" ]; t $? "no cinewave in the version's timings"

# 5) An UPDATED library snapshot reaches the streams with no re-add.
cat > /tmp/task234p_lib2.json <<EOF
{"password":"$PW","local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_anikage":"on","source_animo":"on","source_hianime":"on","source_movix":"on","source_cinewave":"off","source_hdhub4uv2":"off","source_watchseries":"off","source_vegamovies":"off","source_vidfast":"off","source_movieshuntv2":"off","res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}},
  {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on","res_1080":"on","max_timeout":6,"sync_id":"$V_AIO"}}],
 "activated_version_id":"$V_AIO"}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' --data-binary @/tmp/task234p_lib2.json "$BASE/api/config/library/$U" --max-time 60)
[ "$code" = "200" ]; t $? "library PUT with an updated snapshot (got $code)"
bridged2=$(curl -s "$BASE/api/config/$V_TEST" --max-time 25 | storeOn)
[ "$bridged2" = "4" ]; t $? "store converged to the updated snapshot (4 on) (got: $bridged2)"
dbg2=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 120)
[ "$(printf '%s' "$dbg2" | jqf '.sourceCount')" = "4" ]; t $? "version streams follow the updated snapshot (got: $(printf '%s' "$dbg2" | jqf '.sourceCount'))"

# 6) Restore the canonical anime-only snapshot through FULL Save Configuration
#    (the save route bridges too).
cat > /tmp/task234p_save.json <<EOF
{"password":"$PW","userUUID":"$U","force":true,"config":{"sync_id":"$SID","res_1080":"on","max_timeout":45,
 "source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on",
 "local_versions":[
  {"id":"$V_TEST","label":"Test","createdAt":"2026-10-10T00:00:00.000Z","config":{$ANIME_ON,$ANIME_OFF,"res_1080":"on","max_timeout":5,"sync_id":"$V_TEST"}},
  {"id":"$V_AIO","label":"AIO","createdAt":"2026-10-10T00:00:00.000Z","config":{"source_cinewave":"on","source_anikage":"on","source_animo":"on","source_hianime":"on","res_1080":"on","max_timeout":6,"sync_id":"$V_AIO"}}],
 "activated_version_id":"$V_AIO"}}
EOF
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task234p_save.json "$BASE/api/config/save" --max-time 60)
[ "$code" = "200" ]; t $? "full Save Configuration (got $code)"
bridged3=$(curl -s "$BASE/api/config/$V_TEST" --max-time 25 | storeOn)
[ "$bridged3" = "3" ]; t $? "save route bridged the snapshots (3 on) (got: $bridged3)"

# 7) /api/config/load re-warms (login parity) + stored settings preserved.
cat > /tmp/task234p_load.json <<EOF
{"password":"$PW"}
EOF
loaded=$(curl -s -X POST -H 'Content-Type: application/json' --data-binary @/tmp/task234p_load.json "$BASE/api/config/load/$U" --max-time 60)
[ "$(printf '%s' "$loaded" | jqf '.success')" = "true" ]; t $? "load account"
[ "$(printf '%s' "$loaded" | jqf '.config.max_timeout')" = "45" ]; t $? "stored settings byte-preserved (got: $(printf '%s' "$loaded" | jqf '.config.max_timeout'))"
dbg3=$(curl -s "$BASE/stremio/$U-$V_TEST/debug/stream?type=movie&id=tt1375666" --max-time 120)
[ "$(printf '%s' "$dbg3" | jqf '.sourceCount')" = "3" ]; t $? "post-load version streams still anime-only (got: $(printf '%s' "$dbg3" | jqf '.sourceCount'))"

# 8) Manifest identity + naming + gear link + alias + auth.
body=$(curl -s "$BASE/stremio/$U-$V_TEST/manifest.json" --max-time 25)
[ "$(printf '%s' "$body" | jqf '.id')" = "community.phoenix.addon.$V_TEST" ]; t $? "TEST manifest distinct id"
[ "$(printf '%s' "$body" | jqf '.name')" = "PhoeniX Test" ]; t $? "TEST manifest name (got: $(printf '%s' "$body" | jqf '.name'))"
printf '%s' "$body" | jqf '.configURL' | grep -q "configure?version=$V_TEST"; t $? "gear link carries ?version="
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-unknown234slug/manifest.json" --max-time 25)
[ "$code" = "200" ]; t $? "unknown slug aliases, never 404 (got $code)"
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT -H 'Content-Type: application/json' -d '{"password":"wrong","local_versions":[]}' "$BASE/api/config/library/$U" --max-time 60)
[ "$code" = "401" ]; t $? "wrong password → 401 (got $code)"

echo "task234_prod_verify: $pass pass / $fail fail"
[ "$fail" = "0" ]
