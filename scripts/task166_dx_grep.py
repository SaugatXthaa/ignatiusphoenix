#!/usr/bin/env python3
"""Grep dexter.pw bundles for keywords with plain find() (no backtracking)."""
import sys

js = ""
for f in ["/tmp/dx_index.js", "/tmp/dx_session.js", "/tmp/dx_common.js"]:
    try:
        js += open(f, encoding="utf-8", errors="replace").read() + "\n"
    except Exception as e:
        print("skip", f, e)

kws = sys.argv[1:] or ["import.meta.env", "v.cno", "/hls/", "kind:`hls`", "license", "apiBase"]
for kw in kws:
    print(f"===== [{kw}]")
    start, shown = 0, 0
    low = js
    while shown < 6:
        i = low.find(kw, start)
        if i < 0:
            break
        s = max(0, i - 70)
        frag = js[s:i + 110].replace("\n", " ")
        print("   ", frag[:190])
        start = i + len(kw)
        shown += 1
    if shown == 0:
        print("    (none)")
