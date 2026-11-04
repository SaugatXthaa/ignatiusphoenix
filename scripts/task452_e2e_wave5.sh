#!/usr/bin/env bash
# Task 452 E2E wave 5: /proxy tree walk + TV + anime stream-route verification
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e5.log
: > "$LOG"
pkill -f "node src/index.js" 2>/dev/null
sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
for i in $(seq 1 40); do
  curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"' && break
  sleep 1
done

probe () { # $1=url $2=outfile $3=label
  curl -s -m 55 "$1" -o "$2"
  python3 - "$3" <<'PY'
import json, sys
label = sys.argv[1]
try:
    d = json.load(open('/tmp/stream_round5.json'))
    streams = d.get('streams') or []
except Exception as e:
    print(f'  {label}: parse fail {e}'); raise SystemExit
v = [s for s in streams if 'vidly' in json.dumps(s.get('behaviorHints') or {}).lower() or 'Vidly' in str(s.get('title',''))]
print(f'  {label}: total {len(streams)} | vidly {len(v)}')
for s in v[:3]:
    print('    ', (s.get('title') or '').replace(chr(10),' ')[:105])
    print('       url:', (s.get('url') or '')[:100])
PY
}

echo "== movie round 1 (warm the tail) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_round5.json
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/stream_round5.json'))
    print('   total:', len(d.get('streams') or []))
except Exception as e: print('   parse fail', e)
PY

echo "== TV round (GoT S1E1) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/series/tmdb:1399:1:1.json" -o /tmp/stream_round5.json
probe "http://127.0.0.1:7331/stream/series/tmdb:1399:1:1.json" /dev/null "tv r1"

echo "== anime round (AoT S1E1) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/series/tmdb:1429:1:1.json" -o /tmp/stream_round5.json
probe "x" /dev/null "anime r1"

echo "== pause for tail convergence =="
sleep 25

echo "== TV round 2 =="
curl -s -m 55 "http://127.0.0.1:7331/stream/series/tmdb:1399:1:1.json" -o /tmp/stream_round5.json
probe "x" /dev/null "tv r2"

echo "== anime round 2 =="
curl -s -m 55 "http://127.0.0.1:7331/stream/series/tmdb:1429:1:1.json" -o /tmp/stream_round5.json
probe "x" /dev/null "anime r2"

echo "== /proxy tree walk (movie Edge card) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_round5.json
python3 - <<'PY'
import json, re, urllib.request
d = json.load(open('/tmp/stream_round5.json'))
streams = d.get('streams') or []
v = [s for s in streams if 'Vidly' in str(s.get('title',''))]
proxy = next((s for s in v if '/proxy' in (s.get('url') or '')), None)
if not proxy:
    print('  no /proxy vidly card this round'); raise SystemExit
u = proxy['url']
print('  proxy card:', u[:120])
req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
body = urllib.request.urlopen(req, timeout=45).read().decode('utf-8', 'replace')
print('  master #EXTM3U:', body.startswith('#EXTM3U'), '| /proxy children:', body.count('/proxy?'), '| EXT-X-MEDIA:', body.count('#EXT-X-MEDIA'))
m = re.search(r'/proxy\?[^"\s]+', body)
if m:
    child = 'http://127.0.0.1:7331' + m.group(0)
    req2 = urllib.request.Request(child, headers={'User-Agent': 'Mozilla/5.0'})
    body2 = urllib.request.urlopen(req2, timeout=45).read(2000).decode('utf-8', 'replace')
    print('  variant #EXTM3U:', body2.startswith('#EXTM3U'), '| rewritten segments:', body2.count('/proxy?'))
    m2 = re.search(r'/proxy\?[^"\s]+', body2)
    if m2:
        seg = 'http://127.0.0.1:7331' + m2.group(0)
        req3 = urllib.request.Request(seg, headers={'User-Agent': 'Mozilla/5.0', 'Range': 'bytes=0-3999'})
        r3 = urllib.request.urlopen(req3, timeout=45)
        head = r3.read(188 * 4)
        sync = sum(1 for o in range(0, len(head), 188) if o < len(head) and head[o] == 0x47)
        print('  segment status:', r3.status, '| ct:', r3.headers.get('Content-Type'), '| TS sync:', sync, '/', len(head)//188)
PY

echo "== vidly log lines =="
grep "\[vidly\]" "$LOG" | tail -6

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
