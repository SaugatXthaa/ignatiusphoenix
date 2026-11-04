#!/usr/bin/env bash
# Task 452 E2E wave 6: /proxy tree walk over http (local scheme)
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e6.log
: > "$LOG"
pkill -f "node src/index.js" 2>/dev/null
sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break
  sleep 1
done

echo "== movie r1 =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_r6.json > /dev/null
sleep 22
echo "== movie r2 =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_r6.json
python3 - <<'PY'
import json, re, urllib.request
d = json.load(open('/tmp/stream_r6.json'))
streams = d.get('streams') or []
v = [s for s in streams if 'Vidly' in str(s.get('title', ''))]
proxy = next((s for s in v if '/proxy' in (s.get('url') or '')), None)
if not proxy:
    print('  no /proxy vidly card this round — vidly cards:', len(v))
    raise SystemExit
u = proxy['url'].replace('https://127.0.0.1:7331', 'http://127.0.0.1:7331')
print('  proxy card:', u[:130])
UA = {'User-Agent': 'Mozilla/5.0'}
body = urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=45).read().decode('utf-8', 'replace')
print('  MASTER #EXTM3U:', body.startswith('#EXTM3U'), '| /proxy children:', body.count('/proxy?'), '| EXT-X-MEDIA:', body.count('#EXT-X-MEDIA'))
m = re.search(r'/proxy\?[^"\s]+', body)
child = 'http://127.0.0.1:7331' + m.group(0)
body2 = urllib.request.urlopen(urllib.request.Request(child, headers=UA), timeout=45).read(3000).decode('utf-8', 'replace')
print('  VARIANT #EXTM3U:', body2.startswith('#EXTM3U'), '| rewritten segments:', body2.count('/proxy?'))
m2 = re.search(r'/proxy\?[^"\s]+', body2)
seg = 'http://127.0.0.1:7331' + m2.group(0)
r3 = urllib.request.urlopen(urllib.request.Request(seg, headers={**UA, 'Range': 'bytes=0-3999'}), timeout=45)
head = r3.read()
sync = sum(1 for o in range(0, len(head), 188) if head[o] == 0x47)
print('  SEGMENT status:', r3.status, '| ct:', r3.headers.get('Content-Type'), '| bytes:', len(head), '| TS sync:', sync, '/', len(head)//188)
PY

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
