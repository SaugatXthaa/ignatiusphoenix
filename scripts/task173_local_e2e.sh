#!/bin/bash
# Task 173 — boot addon + probe multishows in ONE session (sandbox kills bg procs)
cd /home/z/my-project/phoenix-analysis
pkill -f "node src/index.js" 2>/dev/null; sleep 1
PORT=7000 nohup node src/index.js > /tmp/mx_boot.log 2>&1 &
SERVER_PID=$!
sleep 6
echo "=== server up (pid $SERVER_PID) ==="

probe () {
  local label="$1" url="$2"
  echo "--- $label ---"
  curl -s -m 75 "$url" -o /tmp/mx_last.json -w "HTTP %{http_code} in %{time_total}s\n"
  python3 - <<'EOF'
import json, sys
try:
    d = json.load(open('/tmp/mx_last.json'))
except Exception as e:
    print('  (non-json or empty):', e); sys.exit(0)
def find_cards(o):
    if isinstance(o, dict):
        for k in ('cards', 'streams', 'results'):
            if isinstance(o.get(k), list) and o[k] and isinstance(o[k][0], dict) and ('name' in o[k][0] or 'title' in o[k][0] or 'meta' in o[k][0]):
                return o[k]
        for v in o.values():
            r = find_cards(v)
            if r: return r
    if isinstance(o, list) and o and isinstance(o[0], dict):
        return o
    return None
cards = find_cards(d)
if not cards:
    print('  keys:', list(d.keys())[:8])
    print('  err:', d.get('error'))
else:
    print('  CARDS:', len(cards))
    for c in cards[:8]:
        name = c.get('name') or c.get('title') or ''
        meta = c.get('meta') or {}
        desc = c.get('description') or meta.get('title') or ''
        subs = meta.get('subtitles') or c.get('subtitles') or []
        print(f"   - {str(name)[:70]} | subs={len(subs)}")
EOF
}

probe "multishows movie The Colony (tmdb:2300319)" "http://127.0.0.1:7000/debug/source/multishows?type=movie&id=tmdb:2300319&full=1"
probe "multishows series the-boys S4E5 (tmdb:76479)" "http://127.0.0.1:7000/debug/source/multishows?type=series&id=tmdb:76479:4:5&full=1"

echo "=== provider log lines ==="
grep -E "\[MultiShows\]|\[multishows\]" /tmp/mx_boot.log | tail -20
echo "=== errors ==="
grep -iE "error|throw|unhandled" /tmp/mx_boot.log | grep -v "getStreams error" | head -6
kill $SERVER_PID 2>/dev/null
echo "=== done ==="
