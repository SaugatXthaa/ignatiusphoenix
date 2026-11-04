#!/usr/bin/env bash
# Task 452 vidly addon-level E2E (single-invocation: boot, probe, kill)
set -u
cd "$(dirname "$0")/.." || exit 1
LOG=/tmp/vidly_e2e_server.log
: > "$LOG"

pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7331 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
UP=0
for i in $(seq 1 40); do
  if curl -s --max-time 2 http://127.0.0.1:7331/health | grep -q '"status":"ok"'; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then echo "SERVER FAILED TO BOOT"; tail -20 "$LOG"; kill $SRV 2>/dev/null; exit 1; fi
echo "== server up =="

echo "== health =="
curl -s http://127.0.0.1:7331/health | python3 -c "import json,sys; d=json.load(sys.stdin); print('version:', d.get('version'), '| sources:', len(d.get('sources',[])), '| vidly:', 'vidly' in d.get('sources',[]))"

echo "== sources.json vidly row =="
curl -s http://127.0.0.1:7331/sources.json | python3 -c "
import json,sys
d=json.load(sys.stdin)
rows = d.get('sources', d) if isinstance(d, dict) else d
arr = rows if isinstance(rows, list) else list(rows.values())
row = next((s for s in arr if s.get('id')=='vidly'), None)
print('rows:', len(arr), '| vidly row:', json.dumps(row)[:200] if row else 'MISSING')"

echo "== /debug/source/vidly movie (Iron Man tmdb:1726) =="
curl -s -m 55 "http://127.0.0.1:7331/debug/source/vidly?type=movie&id=tmdb:1726" -o /tmp/dbg_vidly_movie.json
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/dbg_vidly_movie.json'))
except Exception as e:
    print('  parse fail:', e); raise SystemExit
rows = d.get('rows') or d.get('streams') or d.get('results') or []
print('  keys:', sorted(d.keys())[:12])
print('  rows:', len(rows))
for r in rows[:8]:
    meta = r.get('meta') or {}
    url = r.get('url') or (r.get('url') or {})
    u = url if isinstance(url, str) else (url.get('href') or '')
    print('  ', r.get('quality') or meta.get('quality'), '|', meta.get('serverName'), '|', u[:110])
PY

echo "== real /stream route (movie, full chain) =="
curl -s -m 55 "http://127.0.0.1:7331/stream/movie/tmdb:1726.json" -o /tmp/stream_vidly.json
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/stream_vidly.json'))
except Exception as e:
    print('  parse fail:', e); raise SystemExit
streams = d.get('streams') or []
vidly = [s for s in streams if 'Vidly' in (s.get('title') or '') or 'Vidly' in (s.get('name') or '')]
print('  total streams:', len(streams), '| vidly-branded:', len(vidly))
for s in vidly[:6]:
    print('  ', (s.get('title') or '')[:110])
PY

echo "== /proxy verification for a rousav (Referer-gated) card =="
python3 - <<'PY'
import json, urllib.request, urllib.parse
d = json.load(open('/tmp/dbg_vidly_movie.json'))
rows = d.get('rows') or d.get('streams') or d.get('results') or []
proxy_url = None
for r in rows:
    u = r.get('url')
    u = u if isinstance(u, str) else (u or {}).get('href', '')
    if '/proxy' in u:
        proxy_url = u
        break
print('  proxy card found:', bool(proxy_url))
if proxy_url:
    try:
        req = urllib.request.Request(proxy_url, headers={'User-Agent': 'Mozilla/5.0'})
        body = urllib.request.urlopen(req, timeout=40).read().decode('utf-8', 'replace')
        ok = body.startswith('#EXTM3U')
        rewritten = body.count('/proxy?') if ok else 0
        media = body.count('#EXT-X-MEDIA')
        print('  /proxy master:', ok, '| rewritten children:', rewritten, '| EXT-X-MEDIA rows:', media)
        print('  first lines:', body[:200].replace('\n', ' | '))
    except Exception as e:
        print('  /proxy fetch fail:', e)
PY

echo "== /proxy verification for a headerless (streamrip/prism) card =="
python3 - <<'PY'
import json, urllib.request
d = json.load(open('/tmp/dbg_vidly_movie.json'))
rows = d.get('rows') or d.get('streams') or d.get('results') or []
for r in rows:
    u = r.get('url')
    u = u if isinstance(u, str) else (u or {}).get('href', '')
    if u.startswith('http') and '/proxy' not in u:
        print('  direct card:', u[:90])
        try:
            req = urllib.request.Request(u, headers={'User-Agent': 'Mozilla/5.0'})
            body = urllib.request.urlopen(req, timeout=40).read(400).decode('utf-8', 'replace')
            print('  direct master #EXTM3U:', body.startswith('#EXTM3U'))
        except Exception as e:
            print('  direct fetch fail (upstream flap window):', str(e)[:80])
        break
PY

kill $SRV 2>/dev/null
sleep 1
pkill -f "node src/index.js" 2>/dev/null
echo "== done =="
