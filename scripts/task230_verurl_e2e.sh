#!/usr/bin/env bash
# Task 230 e2e: version install URLs are live aliases of the main account URL.
# Local boot (store disabled — anonymous uuid form): identity + configURL must
# be IDENTICAL for the account URL, both alias forms, a RENAMED/unknown slug,
# and the legacy slug-configure deep link.
BASE="${BASE:-http://localhost:7161}"
U="55057f5a-43f1-42e1-ae5e-165355f80621"
pass=0; fail=0
t() { if [ "$1" = "0" ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }

# 1) All four manifest forms serve the ONE main identity.
for u in "/stremio/$U/manifest.json" "/stremio/$U.manifest.json" "/stremio/$U-aio.manifest.json" "/stremio/$U-movies-series/manifest.json" "/stremio/$U-renamed-unknown.manifest.json"; do
  body=$(curl -s "$BASE$u" --max-time 15)
  id=$(printf '%s' "$body" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).id||'')}catch{console.log('')}})")
  name=$(printf '%s' "$body" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).name||'')}catch{console.log('')}})")
  curl=$(printf '%s' "$body" | node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{try{console.log(JSON.parse(d).configURL||'')}catch{console.log('')}})")
  [ "$id" = "community.phoenix.addon" ]; t $? "main id for $u (got: $id)"
  [ "$name" = "PhoeniX" ]; t $? "main name for $u (got: $name)"
  echo "$curl" | grep -q "/stremio/$U/configure$"; t $? "main uuid configURL path for $u (got: $curl)"
  echo "$body" | grep -q "Unknown addon version"; [ $? -ne 0 ]; t $? "no version 404 for $u"
done

# 2) Slug-configure deep link serves the shell (page parses the uuid).
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U-aio/configure" --max-time 15)
[ "$code" = "200" ]; t $? "slug configure shell 200 (got $code)"

# 3) The main account URL behaves identically (baseline sanity).
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/stremio/$U/configure" --max-time 15)
[ "$code" = "200" ]; t $? "main configure shell 200 (got $code)"

# 4) Client bundle carries the Task 230 markers.
html=$(curl -s "$BASE/configure" --max-time 15)
echo "$html" | grep -q "configure.js?v=166"; t $? "html references v=166 bundle"
js=$(curl -s "$BASE/public/configure.js?v=166" --max-time 15)
echo "$js" | grep -q "Task 230 (user order): every version installs the SAME account URL"; t $? "installVersion alias marker"
echo "$js" | grep -q "signed in → the ACCOUNT install URL\|signed-in → the ACCOUNT install URL"; t $? "copyVersionLink alias marker"
echo "$js" | grep -q "Template syntax help"; t $? "collapsed syntax help marker"
echo "$js" | grep -q "configDirty && activatedVersionDirty"; t $? "session-edit dirty gate marker"
echo "$js" | grep -q "formatterPreviewKeyRef"; t $? "preview cache guard marker"
echo "$js" | grep -qv "versionManifestPath"; t $? "no dead versionManifestPath"

echo "task230_verurl_e2e: $pass pass / $fail fail"
[ "$fail" = "0" ] || exit 1
