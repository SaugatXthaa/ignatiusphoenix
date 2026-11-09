#!/usr/bin/env python3
"""Task 504 decisive S22E3 re-probe — the Task-503 variance law: read the
store's queryHits before/after isolated probes; a delta proves the index rows
are served (a miss is a latency window, not a gap)."""
import json
import time
import urllib.parse
import urllib.request

BASE = "https://ignatiusphoenix-7u20.onrender.com"


def get_json(path, timeout=90):
    with urllib.request.urlopen(f"{BASE}{path}", timeout=timeout) as r:
        return json.loads(r.read().decode())


def stats():
    return (get_json("/debug/streamcache", 30).get("antarcticaIndex") or {})


for rnd in range(1, 4):
    before = stats()
    t0 = time.time()
    d = get_json(f"/debug/source/antarctica?type=series&id={urllib.parse.quote('tmdb:37854:22:3')}&wait=20000", 120)
    dt = time.time() - t0
    after = stats()
    hits_delta = (after.get("queryHits") or 0) - (before.get("queryHits") or 0)
    lanes = {}
    for c in (d.get("results") or []):
        desc = str((c.get("meta") or {}).get("description") or "")
        key = "OnePace-recut(seed)" if "One Pace recut" in desc else ("own-index" if ("own index" in desc or "learned" in desc) else desc[:30])
        lanes[key] = lanes.get(key, 0) + 1
    print(f"round {rnd}: count={d.get('count')} in {dt:.1f}s | queryHits delta={hits_delta} "
          f"(queries {(after.get('queries') or 0) - (before.get('queries') or 0)}) | lanes={json.dumps(lanes)}")
    time.sleep(3)
