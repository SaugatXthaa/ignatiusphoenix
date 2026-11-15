#!/usr/bin/env bash
# Task 480 — SWR e2e on a real local server (:7331, single-shot per sandbox law).
# R1 = real resolve (stores a converged round), R2 = SWR replay (instant,
# byte-identical streams), R3 = different source set = different key = miss.
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/task480_swr_e2e.log
: > "$LOG"

pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
UP=0
for i in $(seq 1 40); do
  if curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"'; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then echo "FAIL server boot"; tail -20 "$LOG"; kill $SRV 2>/dev/null; exit 1; fi
echo "server up"

# (source_vidly probe removed Task 570 with the source — vidlink2 rides in its slot)
URL1="http://127.0.0.1:7331/stream/movie/tt0371746.json?source_vidlink2=on"
URL2="http://127.0.0.1:7331/stream/movie/tt0371746.json?source_moviebox=on"

T0=$(date +%s%3N)
curl -sS --max-time 70 "$URL1" -o /tmp/swr_r1.json -w "R1 http=%{http_code} " 
T1=$(date +%s%3N)
echo "wall=$((T1-T0))ms bytes=$(stat -c %s /tmp/swr_r1.json 2>/dev/null || echo 0)"

curl -s http://127.0.0.1:7331/debug/streamcache | python3 -c "import json,sys; d=json.load(sys.stdin); print('swr after R1:', json.dumps(d.get('swr',{})))"

T2=$(date +%s%3N)
curl -sS --max-time 10 "$URL1" -o /tmp/swr_r2.json -w "R2 http=%{http_code} "
T3=$(date +%s%3N)
echo "wall=$((T3-T2))ms bytes=$(stat -c %s /tmp/swr_r2.json 2>/dev/null || echo 0)"

T4=$(date +%s%3N)
curl -sS --max-time 70 "$URL2" -o /tmp/swr_r3.json -w "R3(different source set) http=%{http_code} "
T5=$(date +%s%3N)
echo "wall=$((T5-T4))ms bytes=$(stat -c %s /tmp/swr_r3.json 2>/dev/null || echo 0)"

curl -s http://127.0.0.1:7331/debug/streamcache | python3 -c "import json,sys; d=json.load(sys.stdin); print('swr final:', json.dumps(d.get('swr',{})))"

python3 - <<'EOF'
import json
r1 = json.load(open('/tmp/swr_r1.json'))
r2 = json.load(open('/tmp/swr_r2.json'))
s1, s2 = r1.get('streams'), r2.get('streams')
print(f"R1 streams={len(s1) if isinstance(s1, list) else 'ERR'}  R2 streams={len(s2) if isinstance(s2, list) else 'ERR'}")
same = isinstance(s1, list) and isinstance(s2, list) and len(s1) == len(s2) and json.dumps(s1, sort_keys=True) == json.dumps(s2, sort_keys=True)
print("IDENTICAL:", same)
EOF

echo "--- swr log lines ---"
grep -a "swr " "$LOG" | tail -6

kill $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
echo "e2e done"
