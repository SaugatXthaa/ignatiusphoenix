#!/usr/bin/env bash
# Task 570 live lane floor — boots :7331 fresh, probes the four changed lanes
# (imdbplay/playimdb/allwish/animelover) + one untouched anime lane (anivibe)
# + one untouched movie lane (vidzee) as no-regression canaries, then exits.
set -u
cd "$(dirname "$0")/.."
LOG=/tmp/px7331_t570.log
rm -f "$LOG"
# kill any stale :7331 listener (a leftover server would serve STALE code and
# answer the health probe — EADDRINUSE boot then poisons the whole floor run)
for pid in $(ss -ltnp 2>/dev/null | rg ':7331\b' | rg -o 'pid=([0-9]+)' -r '$1' | sort -u); do
  kill -9 "$pid" 2>/dev/null && echo "killed stale :7331 pid $pid"
done
sleep 1
PORT=7331 DATABASE_URL='file:///tmp/px7331/laws.db' SECRET_KEY='dev7331-secret' \
  node src/index.js > "$LOG" 2>&1 &
SRV=$!
trap 'kill -9 $SRV 2>/dev/null' EXIT

UP=0
for i in $(seq 1 30); do
  sleep 1
  if curl -s -m 3 http://127.0.0.1:7331/health | rg -q '"status":"ok"'; then UP=1; break; fi
done
if [ "$UP" != "1" ]; then echo "FAIL server boot"; tail -30 "$LOG"; exit 1; fi
echo "server up (pid $SRV)"

probe () { # id type tmdbid
  local id="$1" type="$2" tid="$3"
  echo "--- $id ($type $tid)"
  curl -s -m 90 "http://127.0.0.1:7331/debug/source/$id?type=$type&id=$tid&wait=18000" | python3 -c '
import json,sys
raw=sys.stdin.read()
try: j=json.loads(raw)
except Exception:
    print("  PARSE FAIL raw[:200]:", raw[:200]); sys.exit()
streams=j.get("results") or []
print("  count:", j.get("count", len(streams)), "| error:", j.get("error"))
for s in streams[:5]:
    u=str(s.get("url") or s.get("externalUrl") or "")
    meta=s.get("meta") or {}
    subs=(s.get("subtitles") or meta.get("subtitles") or [])
    print("   -", (s.get("name") or "")[:42], "|", (s.get("quality") or "")[:10],
          "|", u[:88], "| subs:", len(subs), [t.get("lang") for t in subs[:4]],
          "| metaTitle:", str(meta.get("title") or "")[:60])
'
}

probe imdbplay  movie  tmdb:27205          # Inception — vidbolt/orion resolve
probe playimdb  movie  tmdb:27205          # honest-zero expected (mirror list upstream-empty)
probe allwish   series tmdb:209867:2:1     # Frieren S2E1 — anirex 2nd-season row
probe allwish   series tmdb:209867:1:1     # Frieren S1E1 — S1 must win (season law)
probe allwish   series tmdb:127532:2:1     # Solo Leveling S2E1 — season-2 slug shape
probe animelover series tmdb:127532:1:1     # Solo Leveling S1E1 (anilist 151807 measured)
probe anivibe   series tmdb:209867:2:1     # untouched canary (resolver extraction)
probe vidzee    movie  tmdb:27205          # untouched canary

echo "=== boot-log lane lines ==="
rg -i "\[imdbplay\]|\[playimdb\]|\[allwish\]|\[animelover\]|\[anivibe\]|\[vidzee\]" "$LOG" | head -40
echo "=== done"
