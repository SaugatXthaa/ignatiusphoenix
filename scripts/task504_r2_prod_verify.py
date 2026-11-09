#!/usr/bin/env python3
"""Task 504-r2 production verify — wait for 1.9.307, then prove the
reconciliation fix on the covered-episode classes (the vendor pack map:
abs 62 -> S2E1, abs 100 -> S4E9, abs 500 -> S13E79, abs 1091/1092 -> S22E3/E4)
plus the held baselines."""
import json
import time
import urllib.parse
import urllib.request

BASE = "https://ignatiusphoenix-7u20.onrender.com"

PROBES = [
    ("OP S22E3  (abs 1091, pack 1091-1092)", "series", "tmdb:37854:22:3", "8 (2 seed + 6 vendor)"),
    ("OP S22E4  (abs 1092, same pack)", "series", "tmdb:37854:22:4", "~8"),
    ("OP S2E1   (abs 62)", "series", "tmdb:37854:2:1", "vendor-covered"),
    ("OP S4E9   (abs 100)", "series", "tmdb:37854:4:9", "vendor-covered"),
    ("OP S13E79 (abs 500)", "series", "tmdb:37854:13:79", "vendor-covered"),
    ("OP S1E1   (abs 1)", "series", "tmdb:37854:1:1", "35 (r2 baseline)"),
    ("OP S5E1   (abs 131, NOT vendor-covered)", "series", "tmdb:37854:5:1", "honest low"),
    ("HOTD S03E01", "series", "tt11198330:3:1", "1-7 (prod rows)"),
    ("Friday Night (Class-B movie)", "movie", "tt0165583", "10"),
    ("Iron Man (tmdb, capture)", "movie", "tmdb:1726", "19"),
]


def get_json(path, timeout=90):
    with urllib.request.urlopen(f"{BASE}{path}", timeout=timeout) as r:
        return json.loads(r.read().decode())


print("waiting for Render deploy → 1.9.307 …")
deadline = time.time() + 900
version = None
while time.time() < deadline:
    try:
        version = get_json("/manifest.json", 30).get("version")
        if version == "1.9.307":
            print(f"manifest version: {version} ✓")
            break
        print(f"  version={version} — retrying")
    except Exception as e:
        print(f"  probe error ({str(e)[:60]}) — retrying")
    time.sleep(20)
if version != "1.9.307":
    raise SystemExit(f"deploy did not land (last={version})")

time.sleep(12)
try:
    ai = get_json("/debug/streamcache", 30).get("antarcticaIndex") or {}
    print("store:", json.dumps({k: ai.get(k) for k in ("ingestedRows", "writesOk", "writesFailed", "lastError")}))
except Exception as e:
    print("streamcache:", str(e)[:100])

total = 0
print(f"\n{'probe':<40} count  lane-census")
for label, typ, pid, expect in PROBES:
    try:
        d = get_json(f"/debug/source/antarctica?type={typ}&id={urllib.parse.quote(pid)}&wait=20000", 120)
        n = int(d.get("count") or 0)
        total += n
        lanes = {}
        for c in (d.get("results") or []):
            desc = str((c.get("meta") or {}).get("description") or "")
            k = "seed" if "One Pace recut" in desc else ("index" if "learned from this addon" in desc else "other")
            lanes[k] = lanes.get(k, 0) + 1
        print(f"{label:<40} {n:>5}  {json.dumps(lanes)}  (expect {expect})")
    except Exception as e:
        print(f"{label:<40} ERROR {str(e)[:70]}")
print(f"\nTOTAL: {total}")
