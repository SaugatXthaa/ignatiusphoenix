#!/bin/bash
# Task 595 — movies4u lane local boot E2E: boot the real server, probe the
# new lane through the FULL addon stack (/debug/source + the real /stream
# user path), verify the hub-card play-time chain, then kill the server.
cd /home/z/my-project/phoenix-analysis
export PORT=7361
node src/index.js > /tmp/m4u_boot.log 2>&1 &
BOOTPID=$!
echo "boot pid $BOOTPID"
for i in $(seq 1 40); do
  sleep 1
  if curl -s --max-time 3 http://127.0.0.1:7361/health 2>/dev/null | rg -q "\"ok\"|version"; then
    echo "server up after ${i}s"; break
  fi
done
curl -s --max-time 5 http://127.0.0.1:7361/health | python3 -c "import json,sys; d=json.load(sys.stdin); print('health:', d.get('status'), d.get('version'))" 2>/dev/null || echo "HEALTH FAIL"

echo '── 1. movies4u isolated: Possible Love (movie, hubcloud generation)'
timeout 90 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=movie&id=tmdb:1483525&wait=30000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('  count:', d.get('count'), 'timedOut:', d.get('timedOut'), 'errors:', d.get('error'))
for c in (d.get('results') or [])[:4]:
    m = c.get('meta') or {}
    print('   card:', str(m.get('title'))[:60], '| q:', m.get('quality'), '| rel:', str(m.get('releaseName'))[:55])
"

echo '── 2. movies4u isolated: Remarried Empress S01E01 (series, hubcloud episodes)'
timeout 90 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=series&id=tmdb:279246:1:1&wait=30000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('  count:', d.get('count'), 'timedOut:', d.get('timedOut'))
for c in (d.get('results') or [])[:4]:
    m = c.get('meta') or {}
    print('   card:', str(m.get('title'))[:60], '| q:', m.get('quality'), '| ep:', m.get('episode'), '| season:', m.get('season'))
"

echo '── 3. movies4u isolated: Solo Leveling S01E01 (anime, fastdl direct)'
timeout 90 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=series&id=tmdb:127532:1:1&wait=30000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('  count:', d.get('count'), 'timedOut:', d.get('timedOut'))
for c in (d.get('results') or [])[:4]:
    m = c.get('meta') or {}
    u = str(c.get('url') or '')
    print('   card:', str(m.get('title'))[:60], '| q:', m.get('quality'), '| host:', u.split('/')[2] if u.count('/') > 2 else u[:40])
"

echo '── 4. movies4u isolated: Queen of Tears S01E01 (k-drama)'
timeout 90 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=series&id=tmdb:215720:1:1&wait=30000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('  count:', d.get('count'), 'timedOut:', d.get('timedOut'))
for c in (d.get('results') or [])[:3]:
    m = c.get('meta') or {}
    print('   card:', str(m.get('title'))[:60], '| q:', m.get('quality'), '| rel:', str(m.get('releaseName'))[:55])
"

echo '── 5. real /stream user path — movies4u ENABLED via config (toggled-on source)'
timeout 90 curl -s "http://127.0.0.1:7361/stream/series/tmdb%3A127532%3A1%3A1.json?source_movies4u=on" -o /tmp/m4u_stream.json -w "  stream HTTP %{http_code} (%{time_total}s)\n"
python3 -c "
import json
try:
    d = json.load(open('/tmp/m4u_stream.json'))
    streams = d.get('streams') or []
    m4u = [s for s in streams if 'Movies4u' in str(s.get('name') or '') or 'Movies4u' in str(s.get('title') or '')]
    print('  wire streams total:', len(streams), '| movies4u cards:', len(m4u))
    for s in m4u[:4]:
        print('   wire:', str(s.get('name'))[:60])
        print('        title:', str(s.get('title'))[:80])
        print('        url:', str(s.get('url'))[:85])
except Exception as e:
    print('  stream parse fail:', e)
"

echo '── 5b. real /stream user path — MOVIE via config (Possible Love, hubcloud row)'
timeout 90 curl -s "http://127.0.0.1:7361/stream/movie/tmdb%3A1483525.json?source_movies4u=on" -o /tmp/m4u_stream_m.json -w "  stream HTTP %{http_code} (%{time_total}s)\n"
python3 -c "
import json
try:
    d = json.load(open('/tmp/m4u_stream_m.json'))
    streams = d.get('streams') or []
    m4u = [s for s in streams if 'Movies4u' in str(s.get('name') or '') or 'Movies4u' in str(s.get('title') or '')]
    print('  wire streams total:', len(streams), '| movies4u cards:', len(m4u))
    for s in m4u[:3]:
        print('   wire:', str(s.get('name'))[:60])
        print('        url:', str(s.get('url'))[:85])
except Exception as e:
    print('  stream parse fail:', e)
"

echo '── 6. hub-card play-time chain: resolve the Remarried Empress E01 hubcloud card'
timeout 90 curl -s "http://127.0.0.1:7361/debug/source/movies4u?type=series&id=tmdb:279246:1:1&wait=30000&full=1" | python3 -c "
import json,sys
d=json.load(sys.stdin)
for c in (d.get('results') or []):
    u = str(c.get('url') or '')
    if 'hubcloud' in u: print('  hubcard url:', u)
"

echo '── 7. SERIES hub-card play-time chain through the merged resolve (Remarried Empress E01)'
timeout 90 curl -s "http://127.0.0.1:7361/stream/series/tmdb%3A279246%3A1%3A1.json?source_movies4u=on" -o /tmp/m4u_stream_s.json -w "  stream HTTP %{http_code} (%{time_total}s)\n"
python3 -c "
import json
try:
    d = json.load(open('/tmp/m4u_stream_s.json'))
    streams = d.get('streams') or []
    m4u = [s for s in streams if 'Movies4u' in str(s.get('name') or '') or 'Movies4u' in str(s.get('title') or '')]
    print('  wire total:', len(streams), '| movies4u:', len(m4u))
    for s in m4u[:4]:
        print('   wire:', str(s.get('name'))[:55], '| url:', str(s.get('url'))[:75])
except Exception as e:
    print('  parse fail:', e)
"

kill $BOOTPID 2>/dev/null
echo "done"
