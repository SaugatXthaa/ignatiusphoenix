#!/usr/bin/env bash
# Task 452 E2E wave 2: /stream post-extractor card verification
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e2.log
: > "$LOG"
pkill -f "node src/index.js" 2>/dev/null
sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break
  sleep 1
done
echo "== /stream full chain (movie tmdb:1726): vidly cards post-extractor =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_vidly2.json
python3 - <<'PY'
import json
d = json.load(open('/tmp/stream_vidly2.json'))
streams = d.get('streams') or []
vidly = [s for s in streams if ((s.get('meta') or {}).get('sourceId') == 'vidly') or ('Vidly' in str(s.get('title', '')))]
print('total streams:', len(streams), '| vidly cards:', len(vidly))
for s in vidly[:6]:
    print('  title:', (s.get('title') or '')[:105])
    print('    url:', (s.get('url') or '')[:115])
    b = s.get('behaviorHints') or {}
    if b.get('proxyHeaders'): print('    proxyHeaders:', json.dumps(b['proxyHeaders'])[:110])
PY

echo "== /proxy tree verification: fetch a vidly /proxy card master =="
python3 - <<'PY'
import json, urllib.request
d = json.load(open('/tmp/stream_vidly2.json'))
streams = d.get('streams') or []
vidly = [s for s in streams if ((s.get('meta') or {}).get('sourceId') == 'vidly') or ('Vidly' in str(s.get('title', '')))]
proxy = next((s for s in vidly if '/proxy' in (s.get('url') or '')), None)
direct = next((s for s in vidly if (s.get('url') or '').startswith('http') and '/proxy' not in s.get('url')), None)
if proxy:
    u = proxy['url']
    print('  proxy card:', u[:120])
    try:
        req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
        body = urllib.request.urlopen(req, timeout=45).read().decode('utf-8', 'replace')
        print('  master #EXTM3U:', body.startswith('#EXTM3U'), '| rewritten /proxy children:', body.count('/proxy?'), '| EXT-X-MEDIA:', body.count('#EXT-X-MEDIA'))
        # walk one rewritten child (variant) to prove the whole-tree Referer chain
        import re
        m = re.search(r'/proxy\?[^"\s]+', body)
        if m:
            child = 'http://127.0.0.1:7331' + m.group(0).replace('http://127.0.0.1:7331', '')
            child = 'http://127.0.0.1:7331' + m.group(0)
            req2 = urllib.request.Request(child, headers={'User-Agent': 'Mozilla/5.0'})
            body2 = urllib.request.urlopen(req2, timeout=45).read(1200).decode('utf-8', 'replace')
            segs = body2.count('/proxy?')
            print('  variant #EXTM3U:', body2.startswith('#EXTM3U'), '| rewritten segment children:', segs)
    except Exception as e:
        print('  /proxy fetch fail:', str(e)[:100])
else:
    print('  no proxy card this round (upstream mix varies)')
if direct:
    print('  direct card:', direct['url'][:100])
PY

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
