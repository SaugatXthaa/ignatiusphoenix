#!/usr/bin/env bash
# Task 452 E2E wave 4: convergence posture — same boot, round 1 → pause → round 2
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e4.log
: > "$LOG"
pkill -f "node src/index.js" 2>/dev/null
sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break
  sleep 1
done

count_vidly () {
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/stream_round.json'))
    streams = d.get('streams') or []
except Exception:
    streams = []
v = [s for s in streams if 'vidly' in json.dumps(s.get('behaviorHints') or {}).lower() or 'vidly' in str(s.get('title','')).lower() or 'Vidly' in str(s.get('title',''))]
print('   total:', len(streams), '| vidly-branded:', len(v))
for s in v[:4]:
    print('    ', (s.get('title') or '').replace('\n', ' ')[:110])
    print('      url:', (s.get('url') or '')[:105])
PY
}

echo "== round 1 (cold) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_round.json
count_vidly

echo "== waiting 20s for background tail convergence =="
sleep 20
grep -c "\[vidly\]" "$LOG" || true
grep "\[vidly\]" "$LOG" | tail -3

echo "== round 2 (converged) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_round.json
count_vidly

echo "== round 3 =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_round.json
count_vidly

echo "== vidly log lines =="
grep "\[vidly\]" "$LOG" | tail -5

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
