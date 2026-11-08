#!/usr/bin/env python3
"""Task 497: B-k mode census — classify atlantic participation per merged round.
Modes: A=in-flight at ship (no timing row, partial) | B=db-hydrate (cached:'db')
C=live but 0/small (lane window) | D=live ok >=5 cards (dash should ship)."""
import json, re, sys, time, urllib.request

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
TITLES = [(85937, 'Demon Slayer', 3), (95479, 'Jujutsu Kaisen', 2)]

def get(u, timeout=120):
    return json.load(urllib.request.urlopen(urllib.request.Request(
        u, headers={'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json'}), timeout=timeout))

out = []
for tid, name, rounds in TITLES:
    for rd in range(1, rounds + 1):
        d = get(f'{BASE}/debug/stream?type=series&id=tmdb:{tid}:1:1')
        row = next((t for t in d.get('sources', []) if t.get('id') == 'atlantic'), None)
        mode = '?'
        if row is None:
            mode = 'A(no-row,partial)' if d.get('partial') else 'A?(no-row,full!)'
        elif row.get('cached') == 'db':
            mode = f"B(db-hydrate,{row.get('count')}cards)"
        elif row.get('status') == 'ok' and (row.get('count') or 0) >= 5:
            mode = f"D(live,{row.get('count')}cards,q={row.get('queueMs')},d={row.get('durationMs')})"
        else:
            mode = f"C(live,{row.get('status')},{row.get('count')}cards,q={row.get('queueMs')},d={row.get('durationMs')})"
        rec = {'title': name, 'round': rd, 'mode': mode, 'total': d.get('totalStreams'),
               'partial': d.get('partial'), 'totalMs': d.get('totalMs'),
               'earlyShip': d.get('earlyShip'), 'row': row}
        out.append(rec)
        print(f"[{name} r{rd}] {mode} | total={d.get('totalStreams')} partial={d.get('partial')} "
              f"totalMs={d.get('totalMs')} earlyShip={d.get('earlyShip')}")
        time.sleep(3)

json.dump(out, open('/tmp/task497_census.json', 'w'), indent=1)
print('saved /tmp/task497_census.json')
