#!/usr/bin/env python3
"""Task 504 production verify — wait for the Render deploy of 1.9.306, then
run the per-title stream-count census on the live addon (the Task-503 baseline
instrument's slate + the new seeded classes)."""
import json
import time
import urllib.request

BASE = "https://ignatiusphoenix-7u20.onrender.com"

PROBES = [
    # (label, type, id, wait_ms, baseline_503)
    ("One Piece S1E1   (tmdb:37854:1:1)", "series", "tmdb:37854:1:1", 20000, 5),
    ("One Piece S22E3  (tmdb:37854:22:3)", "series", "tmdb:37854:22:3", 20000, 4),
    ("HOTD S03E01      (tt11198330:3:1)", "series", "tt11198330:3:1", 20000, 1),
    ("Friday Night     (tt0165583 movie, Class-B r2.dev)", "movie", "tt0165583", 20000, 0),
    ("Breaking Bad S1E1(tt0903747:1:1)", "series", "tt0903747:1:1", 20000, 0),
    ("Iron Man         (tmdb:1726 movie, capture class)", "movie", "tmdb:1726", 20000, 19),
    ("Iron Man         (tt0371746 movie)", "movie", "tt0371746", 20000, 7),
    ("GoT S1E1         (tt0944947:1:1)", "series", "tt0944947:1:1", 20000, 0),
    ("Inception        (tt1375666 movie)", "movie", "tt1375666", 20000, 0),
    ("Solo Leveling S1E1 (tt21270452:1:1)", "series", "tt21270452:1:1", 20000, 0),
]


def get_json(path, timeout=90):
    with urllib.request.urlopen(f"{BASE}{path}", timeout=timeout) as r:
        return json.loads(r.read().decode())


# 1. wait for the deploy: manifest version must read 1.9.306
print("waiting for Render deploy → 1.9.306 …")
deadline = time.time() + 900
version = None
while time.time() < deadline:
    try:
        version = get_json("/manifest.json", 30).get("version")
        if version == "1.9.306":
            print(f"manifest version: {version} ✓ (deploy live)")
            break
        print(f"  version={version} — still old, retrying in 20s")
    except Exception as e:
        print(f"  probe error ({str(e)[:60]}) — retrying in 20s")
    time.sleep(20)
if version != "1.9.306":
    raise SystemExit(f"deploy did not land within 15min (last version={version})")

# 2. give the boot seed ~15s to stage, then read the store stats
time.sleep(15)
try:
    sc = get_json("/debug/streamcache", 30)
    ai = sc.get("antarcticaIndex") or {}
    print("antarcticaIndex stats:", json.dumps({k: ai.get(k) for k in (
        "enabled", "schemaReady", "ingested", "ingestedRows", "writesOk",
        "writesFailed", "queries", "queryHits", "lastError")}))
except Exception as e:
    print("streamcache read failed:", str(e)[:120])

# 3. per-title census
total = 0
print(f"\n{'probe':<46} count  baseline-503  delta")
for label, typ, pid, wait, baseline in PROBES:
    try:
        d = get_json(f"/debug/source/antarctica?type={typ}&id={urllib.request.quote(pid)}&wait={wait}", 120)
        n = int(d.get("count") or 0)
        total += n
        lane = ""
        res = d.get("results") or []
        if res:
            desc = str((res[0].get("meta") or {}).get("description") or "")
            lane = desc[:60]
        print(f"{label:<46} {n:>5}  {baseline:>12}  {'+' if n - baseline >= 0 else ''}{n - baseline:<5} {lane}")
    except Exception as e:
        print(f"{label:<46} ERROR {str(e)[:80]}")
print(f"\nTOTAL across {len(PROBES)} probes: {total}")
