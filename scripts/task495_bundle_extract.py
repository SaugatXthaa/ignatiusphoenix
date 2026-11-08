#!/usr/bin/env python3
"""Task 495: extract full Chione/Lyra functions + surrounding helpers from the bundle."""
import re

b = open('/tmp/atl_bundle.js').read()

def show(kw, before=200, after=1600, n=3):
    idxs = [m.start() for m in re.finditer(re.escape(kw), b)][:n]
    for i in idxs:
        print(f'===== {kw} @ {i} =====')
        print(b[max(0, i - before):i + after])
        print()

# the Chione resolve fetch (uses WY = dash.hls.lol)
show('function IY', 0, 2000, 2)
# find the function that calls ${WY}/resolve
for m in re.finditer(r'function (\w+)\(([^)]*)\)\{const i=new URLSearchParams;[^}]{0,400}', b):
    seg = m.group(0)
    if 'WY' in seg or 'qY' in seg:
        print('===== URLSearchParams fn =====')
        print(seg[:900])
        print()
# mode/original filter + primary selection
show('mode==="original"', 300, 700, 4)
