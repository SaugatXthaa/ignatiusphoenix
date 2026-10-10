#!/bin/bash
# Task 248 — baseline guard + anime isolated probe in one server session.
cd /home/z/my-project/phoenix-analysis
PORT=7252 node src/index.js > /tmp/vidy_boot5.log 2>&1 &
SRV=$!
for i in $(seq 1 20); do sleep 1; curl -s -o /dev/null --max-time 2 "http://127.0.0.1:7252/health" && break; done

echo "=== ANIME: Jujutsu Kaisen S1E1 (tmdb:95479:1:1) ==="
curl -s --max-time 90 "http://127.0.0.1:7252/debug/source/vidy?type=series&id=tmdb:95479:1:1" -o /tmp/vidy_anime.json -w "HTTP %{http_code} in %{time_total}s\n"
python3 - <<'EOF'
import json
d = json.load(open('/tmp/vidy_anime.json'))
servers = {}
for s in (d.get('results') or []):
    m = s.get('meta', {})
    servers[m.get('serverName','?')] = servers.get(m.get('serverName','?'),0)+1
print(f"count={d.get('count')} servers={servers}")
logs = [l for l in (d.get('logs') or []) if 'vidy' in l]
print("logs:", logs[:8])
EOF

echo "=== BASELINE GUARD ==="
kill $SRV 2>/dev/null
node scripts/task51_verify_all.cjs 2>&1 | tail -12
