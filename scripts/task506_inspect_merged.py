#!/usr/bin/env python3
"""Task 506 — inspect merged /debug/stream per-card shape for a source."""
import json, sys

path = sys.argv[1] if len(sys.argv) > 1 else '/tmp/probe_dune2_merged.json'
sid = sys.argv[2] if len(sys.argv) > 2 else 'fourkhdhubone'
j = json.load(open(path))
print('totalStreams:', j.get('totalStreams'), '| partial:', j.get('partial'))
hit = False
for s in j.get('sources', []):
    if s.get('id') == sid:
        hit = True
        print('source keys:', list(s.keys()))
        for k, v in s.items():
            if isinstance(v, list) and v and isinstance(v[0], dict):
                print(f'list field: {k} len={len(v)} item-keys={list(v[0].keys())}')
                for card in v[:12]:
                    print('  name=', repr(card.get('name', ''))[:120])
                    print('  title=', repr(card.get('title', ''))[:220])
                    blob = json.dumps(card, ensure_ascii=False)
                    print('  hybrid-in-card:', 'ybrid' in blob)
                    print('  ---')
                break
        break
if not hit:
    print('source', sid, 'NOT FOUND in sources')
