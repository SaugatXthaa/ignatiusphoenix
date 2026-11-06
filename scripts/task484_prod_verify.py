#!/usr/bin/env python3
"""Task 484 post-deploy production verification (cleanup v1.9.278).
Real-user /stream convergence rounds + /debug/source spot checks.
No code changes — read-only verification against production."""
import json, time, urllib.request, urllib.error, sys

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task484_prod_verify.json"
results = {}

def get(path, timeout=75):
    url = PROD + path
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            return r.status, json.loads(body) if body[:1] in (b"{", b"[") else body[:200], round((time.time()-t0)*1000)
    except urllib.error.HTTPError as e:
        return e.code, e.read()[:200], round((time.time()-t0)*1000)
    except Exception as e:
        return -1, str(e)[:200], round((time.time()-t0)*1000)

# ---- 1. /api/status ----
st, d, ms = get("/api/status")
provs = d.get("providers", {}) if isinstance(d, dict) else {}
ups = [p for p, v in provs.items() if isinstance(v, dict) and v.get("status") == "up"]
downs = sorted(p for p, v in provs.items() if isinstance(v, dict) and v.get("status") != "up")
results["status"] = {"http": st, "version": d.get("version") if isinstance(d, dict) else None,
                     "providers": len(provs), "up": len(ups), "down": downs, "ms": ms}
print(f"[status] http={st} v={results['status']['version']} providers={len(provs)} up={len(ups)} down={len(downs)}")

# ---- 2. real-user /stream convergence: Iron Man (movie) ----
movie_rounds = []
for i in range(3):
    st, d, ms = get("/stream/movie/tt0371746.json")
    cards = len(d.get("streams", [])) if isinstance(d, dict) and isinstance(d.get("streams"), list) else -1
    srcs = sorted({s.get("name", "?") for s in d.get("streams", []) if isinstance(s, dict)}) if cards > 0 else []
    movie_rounds.append({"round": i+1, "http": st, "cards": cards, "ms": ms, "sources": srcs})
    print(f"[stream movie R{i+1}] http={st} cards={cards} in {ms}ms sources={srcs[:8]}{'…' if len(srcs)>8 else ''}")
    if i < 2: time.sleep(2)
results["movie"] = movie_rounds

# ---- 3. real-user /stream convergence: GoT S1E1 (series) ----
series_rounds = []
for i in range(3):
    st, d, ms = get("/stream/series/tmdb:1396:1:1.json")
    cards = len(d.get("streams", [])) if isinstance(d, dict) and isinstance(d.get("streams"), list) else -1
    srcs = sorted({s.get("name", "?") for s in d.get("streams", []) if isinstance(s, dict)}) if cards > 0 else []
    series_rounds.append({"round": i+1, "http": st, "cards": cards, "ms": ms, "sources": srcs})
    print(f"[stream series R{i+1}] http={st} cards={cards} in {ms}ms sources={srcs[:8]}{'…' if len(srcs)>8 else ''}")
    if i < 2: time.sleep(2)
results["series"] = series_rounds

# ---- 4. /debug/source spot checks (Task-483-fixed + flappers) ----
spots = [
    ("animelover", "series", "tmdb:127532:1:1", 12000),   # Solo Leveling S1E1 (Task-483 measured 2 cards)
    ("animotvslash", "series", "tmdb:127532:1:1", 12000), # Sword Art? fallback: same anime id
    ("anichan", "series", "tmdb:127532:1:1", 12000),
    ("gotaku", "series", "tmdb:1396:1:1", 12000),          # GoT
    ("vidly", "movie", "tt0371746", 12000),                # Iron Man
    ("vixsrc", "movie", "tt0371746", 12000),
]
spot_results = {}
for sid, typ, iid, wait in spots:
    st, d, ms = get(f"/debug/source/{sid}?type={typ}&id={iid}&wait={wait}&full=0", timeout=90)
    cnt = d.get("count") if isinstance(d, dict) else None
    err = (d.get("error") or "")[:80] if isinstance(d, dict) else str(d)[:80]
    spot_results[sid] = {"http": st, "count": cnt, "error": err, "ms": ms}
    print(f"[debug/source {sid}] http={st} count={cnt} err={err!r} {ms}ms")
results["spots"] = spot_results

# ---- 5. monitor history snapshot ----
st, d, ms = get("/debug/monitor-history?id=anichan", timeout=30)
if isinstance(d, dict):
    h = d.get("history", [])
    ups_n = sum(1 for s in h if s.get("v") == "up")
    results["monitor_anichan"] = {"http": st, "samples": len(h), "ups": ups_n, "summary": str(d.get("summary"))[:200]}
    print(f"[monitor anichan] samples={len(h)} ups={ups_n}")
else:
    results["monitor_anichan"] = {"http": st, "raw": str(d)[:100]}

with open(OUT, "w") as f:
    json.dump(results, f, indent=1, default=str)
print("\nsaved ->", OUT)

# ---- verdict ----
mv = max(r["cards"] for r in movie_rounds)
sv = max(r["cards"] for r in series_rounds)
al = spot_results.get("animelover", {}).get("count")
am = spot_results.get("animotvslash", {}).get("count")
print(f"\nVERDICT: movie max cards={mv} series max cards={sv} animelover={al} animotvslash={am} version={results['status']['version']}")
ok = mv > 0 and sv > 0 and results["status"]["version"] == "1.9.278"
print("PRODUCTION E2E:", "PASS" if ok else "CHECK NEEDED")
