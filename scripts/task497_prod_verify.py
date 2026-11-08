#!/usr/bin/env python3
"""Task 497 production verify: dash-card consistency across merged rounds on v1.9.300."""
import json, time, urllib.request
from collections import Counter

BASE = 'https://ignatiusphoenix-7u20.onrender.com'

def get(u, timeout=120):
    return json.load(urllib.request.urlopen(urllib.request.Request(
        u, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json'}), timeout=timeout))

def merged(tid, name):
    d = get(f'{BASE}/stream/series/tmdb:{tid}:1:1.json')
    s = d.get('streams', [])
    dash = [x for x in s if '/dashbridge/' in str(x.get('url', ''))]
    atl = [x for x in s if str(x.get('_src')) == 'atlantic']
    faces = []
    for x in dash:
        t = str(x.get('title', ''))
        m = re.search(r'Audio: ([^\n]+)', t)
        faces.append((m.group(1)[:40] if m else '?') + (' DUBBED' if 'DUBBED' in t else ''))
    return {'total': len(s), 'atlantic': len(atl), 'dash': len(dash), 'faces': faces}

def census(tid, name):
    d = get(f'{BASE}/debug/stream?type=series&id=tmdb:{tid}:1:1')
    row = next((t for t in d.get('sources', []) if t.get('id') == 'atlantic'), None)
    if row is None: return 'A(no-row)'
    if row.get('cached') == 'db': return f"B(db,{row.get('count')})"   # MUST NOT HAPPEN on 1.9.300
    return f"{row.get('status')}(q={row.get('queueMs')},d={row.get('durationMs')},n={row.get('count')})"

import re
results = []
for tid, name, mrounds, crounds in [(85937, 'Demon Slayer', 4, 2), (95479, 'Jujutsu Kaisen', 3, 1)]:
    for rd in range(1, mrounds + 1):
        r = merged(tid, name)
        c = census(tid, name) if rd <= crounds else '-'
        results.append((name, rd, r, c))
        print(f"[{name} merged r{rd}] total={r['total']} atlantic={r['atlantic']} DASH={r['dash']} | census={c}")
        for f in r['faces'][:6]: print('     ', f)
        time.sleep(8)

json.dump([{'title': n, 'round': rd, 'r': r, 'census': c} for n, rd, r, c in results],
          open('/tmp/task497_verify.json', 'w'), indent=1)
dash_rounds = sum(1 for _, _, r, _ in results if r['dash'] > 0)
print(f"\nVERDICT: dash cards present in {dash_rounds}/{len(results)} merged rounds")
