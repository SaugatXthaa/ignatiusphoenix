#!/usr/bin/env python3
"""Task 484 follow-up: inspect actual /debug/source response shapes + retry flappers
with the EXACT Task-483-measured titles."""
import json, time, urllib.request, urllib.error

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task484_followup.json"
results = {}

def get(path, timeout=100):
    req = urllib.request.Request(PROD + path, headers={"Accept": "application/json"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            return r.status, (json.loads(body) if body[:1] in (b"{", b"[") else body[:300]), round((time.time()-t0)*1000)
    except urllib.error.HTTPError as e:
        return e.code, e.read()[:300], round((time.time()-t0)*1000)
    except Exception as e:
        return -1, str(e)[:200], round((time.time()-t0)*1000)

def probe(sid, typ, iid, wait=15000, full=1, tries=2):
    for attempt in range(1, tries+1):
        st, d, ms = get(f"/debug/source/{sid}?type={typ}&id={iid}&wait={wait}&full={full}")
        keys = sorted(d.keys())[:12] if isinstance(d, dict) else type(d).__name__
        cnt = d.get("count") if isinstance(d, dict) else None
        err = (d.get("error") or "")[:120] if isinstance(d, dict) else str(d)[:120]
        nres = len(d.get("results", [])) if isinstance(d, dict) else None
        print(f"[{sid} a{attempt}] http={st} {ms}ms count={cnt} results={nres} err={err!r} keys={keys}")
        if isinstance(d, dict) and (cnt or 0) > 0:
            return {"http": st, "count": cnt, "nres": nres, "err": err, "ms": ms, "attempt": attempt, "keys": keys}
        if attempt < tries:
            time.sleep(4)
    return {"http": st, "count": cnt, "nres": nres, "err": err, "ms": ms, "attempt": attempt, "keys": keys}

# 1. animelover — Solo Leveling S1E1 (Task-483 exact measurement)
results["animelover"] = probe("animelover", "series", "tmdb:127532:1:1", wait=20000, tries=2)

# 2. anichan — Solo Leveling S1E1
results["anichan"] = probe("anichan", "series", "tmdb:127532:1:1", wait=20000, tries=2)

# 3. animotvslash — Sword Art Online II S2E2 (the EXACT Task-483-verified title)
results["animotvslash"] = probe("animotvslash", "series", "tmdb:37854:2:2", wait=20000, tries=2)

# 4. gotaku — GoT retry (flapper)
results["gotaku"] = probe("gotaku", "series", "tmdb:1396:1:1", wait=20000, tries=2)

with open(OUT, "w") as f:
    json.dump(results, f, indent=1, default=str)
print("saved ->", OUT)
