#!/bin/bash
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7105 node src/index.js > /tmp/t220_boot7.log 2>&1 &
SRV=$!
sleep 8
echo "=== Stellar (movie Inception) ==="
curl -s "http://127.0.0.1:7105/debug/source/stellar?type=movie&id=tmdb:27205" -m 100 -o /tmp/p_stellar_m.json
echo "=== Stellar (series BB S1E1) ==="
curl -s "http://127.0.0.1:7105/debug/source/stellar?type=series&id=tmdb:1396:1:1" -m 100 -o /tmp/p_stellar_s.json
echo "=== AnimeLover (Frieren S1E1) ==="
curl -s "http://127.0.0.1:7105/debug/source/animelover?type=series&id=tmdb:209867:1:1" -m 100 -o /tmp/p_al_frieren.json
echo "=== AnimeLover (Attack on Titan S1E1) ==="
curl -s "http://127.0.0.1:7105/debug/source/animelover?type=series&id=tmdb:1429:1:1" -m 100 -o /tmp/p_al_aot.json
echo "=== ToonWorld4All (Frieren S1E1) ==="
curl -s "http://127.0.0.1:7105/debug/source/toonworld4all?type=series&id=tmdb:209867:1:1" -m 100 -o /tmp/p_tw_frieren.json
echo "=== ToonWorld4All (Chainsmoker-like: Netflix series fallback — Doraemon) ==="
curl -s "http://127.0.0.1:7105/debug/source/toonworld4all?type=series&id=tmdb:37170:1:1" -m 100 -o /tmp/p_tw_dora.json
kill $SRV 2>/dev/null
echo "=== RESULTS ==="
python3 - <<'PYEOF'
import json
for name, path in [('stellar-m', '/tmp/p_stellar_m.json'), ('stellar-s', '/tmp/p_stellar_s.json'),
                   ('animelover-frieren', '/tmp/p_al_frieren.json'), ('animelover-aot', '/tmp/p_al_aot.json'),
                   ('toonworld-frieren', '/tmp/p_tw_frieren.json'), ('toonworld-dora', '/tmp/p_tw_dora.json')]:
    try:
        d = json.load(open(path))
        results = d.get('results') or []
        print(f"{name:22s} count={d.get('count')} results={len(results)} dur={d.get('durationMs')}ms")
        for r in results[:3]:
            print('   ', str(r.get('url'))[:90])
    except Exception as e:
        print(name, 'ERR', e)
PYEOF
