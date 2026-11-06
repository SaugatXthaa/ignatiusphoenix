#!/usr/bin/env python3
"""Task 485: reproduce the owner's stream-staleness complaint as a real user.
'refresh 3+ times shows the same streams, same sources, same counts — like cached.'
Measures: per-round counts, source composition, Cache-Control header, latency,
plus SWR/durable cache state before and after. Read-only against production."""
import json, time, urllib.request, urllib.error, sys

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task485_staleness_repro.json"
results = {}

def get(path, timeout=75):
    url = PROD + path
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            cc = r.headers.get("Cache-Control", "")
            age = r.headers.get("Age", "")
            data = json.loads(body) if body[:1] in (b"{", b"[") else {}
            return r.status, data, cc, age, round((time.time()-t0)*1000)
    except urllib.error.HTTPError as e:
        return e.code, {}, e.headers.get("Cache-Control", "") if e.headers else "", "", round((time.time()-t0)*1000)
    except Exception as e:
        return -1, {}, str(e)[:120], "", round((time.time()-t0)*1000)

def snapshot(d):
    cards = len(d.get("streams", [])) if isinstance(d.get("streams"), list) else -1
    srcs = sorted({str(s.get("name", "?")) for s in d.get("streams", []) if isinstance(s, dict)}) if cards > 0 else []
    return cards, srcs

# ---- 0. pre-state ----
st, d, cc, age, ms = get("/debug/streamcache")
results["pre_cache"] = {"http": st, "body": d if isinstance(d, dict) else {}}
swr = results["pre_cache"]["body"].get("swr", {})
print(f"[pre] swr hits={swr.get('hits')} stores={swr.get('stores')} entries={swr.get('entries')} | db writesOk={results['pre_cache']['body'].get('writesOk')} hydrateHits={results['pre_cache']['body'].get('hydrateHits')}")

st, d, cc, age, ms = get("/api/status")
provs = d.get("providers", {}) if isinstance(d, dict) else {}
downs = sorted(p for p, v in provs.items() if isinstance(v, dict) and v.get("status") == "down")
ups = [p for p, v in provs.items() if isinstance(v, dict) and v.get("status") == "up"]
results["status"] = {"http": st, "version": d.get("version"), "up": len(ups), "down": downs}
print(f"[status] v={d.get('version')} up={len(ups)}/{len(provs)} down={downs}")

# ---- 1. movie rounds (Iron Man) — rapid real-user refreshes ----
movie = []
for i in range(4):
    st, d, cc, age, ms = get("/stream/movie/tt0371746.json")
    cards, srcs = snapshot(d)
    movie.append({"round": i+1, "http": st, "cards": cards, "ms": ms, "cc": cc, "age": age, "sources": srcs})
    print(f"[movie R{i+1}] http={st} cards={cards} {ms}ms cc='{cc}' age='{age}' srcs={len(srcs)}")
    time.sleep(2)
results["movie"] = movie

# ---- 2. series rounds (GoT S1E1) ----
series = []
for i in range(4):
    st, d, cc, age, ms = get("/stream/series/tmdb:1396:1:1.json")
    cards, srcs = snapshot(d)
    series.append({"round": i+1, "http": st, "cards": cards, "ms": ms, "cc": cc, "age": age, "sources": srcs})
    print(f"[series R{i+1}] http={st} cards={cards} {ms}ms cc='{cc}' age='{age}' srcs={len(srcs)}")
    time.sleep(2)
results["series"] = series

# ---- 3. post-state ----
st, d, cc, age, ms = get("/debug/streamcache")
results["post_cache"] = {"http": st, "body": d if isinstance(d, dict) else {}}
swr = results["post_cache"]["body"].get("swr", {})
print(f"[post] swr hits={swr.get('hits')} staleServes={swr.get('staleServes')} stores={swr.get('stores')} entries={swr.get('entries')} refreshes={swr.get('refreshes')} refreshFails={swr.get('refreshFails')} | db writesOk={results['post_cache']['body'].get('writesOk')}")

# ---- 4. verdict: did ANY round differ? ----
def differ(rounds):
    sets = [tuple(r["sources"]) for r in rounds if r["cards"] > 0]
    counts = [r["cards"] for r in rounds]
    return {"counts": counts, "unique_source_sets": len(set(sets)), "identical_all": len(set(sets)) <= 1 and len(set(counts)) <= 1}
results["verdict"] = {"movie": differ(movie), "series": differ(series)}
print(f"[verdict] movie counts={[r['cards'] for r in movie]} unique_sets={results['verdict']['movie']['unique_source_sets']}")
print(f"[verdict] series counts={[r['cards'] for r in series]} unique_sets={results['verdict']['series']['unique_source_sets']}")

json.dump(results, open(OUT, "w"), indent=1)
print(f"saved {OUT}")
