#!/usr/bin/env bash
# Production subtitle spot-check on the live image (post-reboot resilience proof).
# UUID comes from the owner's known manifest path (config rides the store server-side; no keys here).
set -u
BASE="https://ignatiusphoenix-7u20.onrender.com"
UUID="2413105f-bc18-4c58-9c1e-b4bd198d5087"

probe() {
  local label="$1" type="$2" id="$3"
  local hdr="/tmp/spot_h_$label" body="/tmp/spot_b_$label"
  local t0=$(date +%s%3N)
  local code=$(curl -sS --max-time 70 -D "$hdr" -o "$body" -w "%{http_code}" \
    "$BASE/stremio/$UUID/subtitles/$type/$id.json")
  local t1=$(date +%s%3N)
  echo "=== $label ($type $id) HTTP $code wall=$((t1-t0))ms bytes=$(wc -c < "$body")"
  grep -i "x-phoenix-subs-debug" "$hdr" | tr -d '\r' || echo "(no debug header)"
  node -e "try{const a=JSON.parse(require('fs').readFileSync('$body','utf8'));console.log('tracks='+(Array.isArray(a)?a.length:'?'));const langs={};(Array.isArray(a)?a:[]).forEach(t=>{const l=(t.lang||'?').split('-')[0];langs[l]=(langs[l]||0)+1});console.log('langs='+JSON.stringify(langs))}catch(e){console.log('parse-fail:'+e.message)}"
  echo ""
}

probe ironman  movie  tt0371746
probe got      series tt0944947:1:1
probe frieren  series tmdb:209867:1:1

echo "--- final /health version ---"
curl -sS --max-time 20 "$BASE/health" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log('version='+j.version+' uptime='+Math.round(j.uptime))}catch(e){console.log('health-parse-fail')}})"
