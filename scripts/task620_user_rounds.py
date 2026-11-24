#!/usr/bin/env python3
"""Task 620: multi-round user-path stream measurement for a title.
Hits the real-UUID user stream route N times with per-round wall timing,
counts cards and per-source counts, and dumps full JSON per round.
Usage: python3 scripts/task620_user_rounds.py <type> <imdbId> [rounds] [tag]
"""
import json, sys, time, urllib.request
from collections import Counter

BASE = "https://ignatiusphoenix-7u20.onrender.com"
UUID = "2413105f-bc18-4c58-9c1e-b4bd198d5087"

def round_once(etype, imdb, idx, tag):
    url = f"{BASE}/stremio/{UUID}/stream/{etype}/{imdb}.json"
    t0 = time.time()
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "Mozilla/5.0 (Task620 user-path)"})
        with urllib.request.urlopen(req, timeout=100) as r:
            body = r.read()
            dt = time.time() - t0
            d = json.loads(body)
    except Exception as e:
        dt = time.time() - t0
        print(f"[{tag}] R{idx}: ERROR after {dt:.1f}s: {e}")
        return None
    streams = d.get("streams") or []
    srcs = Counter(s.get("_src", s.get("meta", {}).get("sourceId", "?")) for s in streams)
    with open(f"/tmp/t620_{tag}_r{idx}.json", "wb") as f:
        f.write(body)
    print(f"[{tag}] R{idx}: {dt:.1f}s  cards={len(streams)}  srcs={dict(srcs.most_common())}")
    return dt, len(streams), srcs

if __name__ == "__main__":
    etype = sys.argv[1] if len(sys.argv) > 1 else "movie"
    imdb = sys.argv[2] if len(sys.argv) > 2 else "tt36983905"
    rounds = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    tag = sys.argv[4] if len(sys.argv) > 4 else "uprising"
    results = []
    for i in range(1, rounds + 1):
        r = round_once(etype, imdb, i, tag)
        if r: results.append(r)
        if i < rounds: time.sleep(2)
    print(f"[{tag}] SUMMARY: rounds={len(results)} times={[f'{t:.1f}' for t,_,_ in results]} cards={[c for _,c,_ in results]}")
