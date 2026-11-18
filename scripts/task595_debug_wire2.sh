#!/bin/bash
# Task 595 debug2 — the merged /stream drop, with full boot-log capture
cd /home/z/my-project/phoenix-analysis
export PORT=7361
node src/index.js > /tmp/m4u_boot3.log 2>&1 &
BOOTPID=$!
for i in $(seq 1 40); do sleep 1; if curl -s --max-time 3 http://127.0.0.1:7361/health 2>/dev/null | rg -q "\"ok\""; then break; fi; done
sleep 2

echo '── merged /stream Solo Leveling S1E1 (full wait)'
timeout 120 curl -s "http://127.0.0.1:7361/stream/series/tmdb%3A127532%3A1%3A1.json" -o /tmp/m4u_stream3.json -w "  HTTP %{http_code} size %{size_download} time %{time_total}s\n"
python3 -c "
import json
d = json.load(open('/tmp/m4u_stream3.json'))
streams = d.get('streams') or []
print('  total:', len(streams))
prov = {}
for s in streams:
    m = s.get('meta') or {}
    sid = m.get('sourceId') or m.get('nuvioProvider') or '?'
    prov[sid] = prov.get(sid, 0) + 1
print('  per-source:', prov)
"

echo '── boot log: the movies4u + extractor + resolver story'
rg -n "movies4u|hubcloud|extractor|NuvioExtractor|dropped|filter" /tmp/m4u_boot3.log | rg -v "Sources:|Extractors:" | tail -25

kill $BOOTPID 2>/dev/null
echo done
