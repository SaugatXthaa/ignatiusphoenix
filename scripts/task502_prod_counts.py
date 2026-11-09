#!/usr/bin/env python3
"""Task 502 — PRODUCTION per-title stream-count verify on live 1.9.305.
The Task-492 slate (the verified 112-stream baseline) re-counted + regression
law: counts must hold (the new live lane is an honest no-op until dirs are
configured — production env has no ANTARCTICA_LIVE_DIRS)."""
import json, subprocess, sys

BASE = 'https://ignatiusphoenix-7u20.onrender.com'
SLATE = [
    ('One Piece S1E1',      'series', 'tmdb:37854:1:1'),
    ('One Piece S22E3',     'series', 'tmdb:37854:22:3'),
    ('HOTD S03E01',         'series', 'tt11198330:3:1'),
    ('Game of Thrones S1E1','series', 'tt0944947:1:1'),
    ('Solo Leveling S1E1',  'series', 'tt21298462:1:1'),
    ('Iron Man (movie)',    'movie',  'tt0371746'),
    ('Inception (movie)',   'movie',  'tt1375666'),
    ('The Dark Knight',     'movie',  'tt0468567'),
]

def probe(title, typ, tid):
    url = f'{BASE}/debug/source/antarctica?type={typ}&id={tid}&wait=20000'
    try:
        out = subprocess.run(['curl', '-s', '--max-time', '60', url], capture_output=True, text=True, timeout=65).stdout
        d = json.loads(out)
        return d.get('count'), d.get('timedOut'), d
    except Exception as e:
        return None, None, {'error': str(e)}

total = 0
print(f'{"title":24s} {"count":>6s}  cards')
for title, typ, tid in SLATE:
    c, to, d = probe(title, typ, tid)
    total += c or 0
    print(f'{title:24s} {str(c):>6s}  timedOut={to}')
    for card in (d.get('cards') or d.get('streams') or [])[:3]:
        t = ((card.get('meta') or {}).get('title') or card.get('title') or '')
        print(f'      · {str(t)[:95]}')
print(f'\nTOTAL across {len(SLATE)} isolated probes: {total} playable Antarctica streams')
