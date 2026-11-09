#!/usr/bin/env python3
"""Task 506 — check rendered faces in a plain /stream response for token presence."""
import json, sys

path = sys.argv[1]
src_hint = sys.argv[2] if len(sys.argv) > 2 else '4KHDHub'
j = json.load(open(path))
streams = j.get('streams', [])
print('total:', len(streams))
n = 0
for s in streams:
    if src_hint in (s.get('name', '') + json.dumps(s.get('behaviorHints', {}), ensure_ascii=False)) or src_hint in (s.get('_src') or ''):
        n += 1
        name = s.get('name', '')
        title = (s.get('title') or s.get('description') or '')
        flat = title.replace('\n', ' | ')
        print(f'--- card {n} ---')
        print('name :', name[:110])
        print('title:', flat[:230])
        print('token-check: Hybrid=' + str('ybrid' in title) + ' B&W=' + str(('B&W' in title or 'BLACK' in title.upper())) + ' REPACK=' + str('REPACK' in title.upper()) + ' UNRATED=' + str('NRATED' in title.upper()))
print('source cards total:', n)
