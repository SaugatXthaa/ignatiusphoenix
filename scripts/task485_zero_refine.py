#!/usr/bin/env python3
"""Task 485 r2: refine the 35 census zeros. Anime-class sources get an anime
series title (Solo Leveling tmdb:127532:1:1); slow-chain suspects get 35s waits.
Separates 'legit empty for wrong genre' from 'slow but alive' from 'dead'."""
import json, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task485_zero_refine.json"

ANIME_IDS = {"allwish","anidoor","anikoto","anikototv","animecube","animeflix","animekai",
    "animelover","animesalt","animesdigital","animesuge","animo","animotvslash","anipm",
    "anisnatch","gogoanime","hianime","itachi","nekowatch","toonworld4all","asiantv",
    "anichan","2dhive"}
SLOW_35S = {"uhdmovies","desiflix","rogmovies","vegamovies2","nikastream","bollyflix",
    "kinoger","hdfilme","videasy","cineby","vidly","vidy","persianstremio","animotvslash",
    "hianime","animekai","toonworld4all"}

rows = []
def probe(args):
    sid, typ, iid, wait = args
    url = f"{PROD}/debug/source/{sid}?type={typ}&id={urllib.parse.quote(iid)}&wait={wait}&full=0"
    t0 = time.time()
    try:
        with urllib.request.urlopen(url, timeout=wait/1000 + 80) as r:
            d = json.load(r)
        return {"id": sid, "q": f"{typ}:{iid}", "wait": wait, "count": d.get("count"),
                "ms": d.get("durationMs"), "err": (d.get("error") or "")[:90]}
    except Exception as e:
        return {"id": sid, "q": f"{typ}:{iid}", "wait": wait, "count": None, "err": str(e)[:90]}

import urllib.parse
jobs = []
for sid in ANIME_IDS:
    jobs.append((sid, "series", "tmdb:127532:1:1", 20000))
for sid in SLOW_35S:
    if sid in ANIME_IDS: continue
    jobs.append((sid, "movie", "tt0371746", 35000))
jobs = sorted(set(jobs))
print(f"refining {len(jobs)} probes", flush=True)
with ThreadPoolExecutor(max_workers=5) as ex:
    rows = list(ex.map(probe, jobs))

ok = [r for r in rows if isinstance(r["count"], int) and r["count"] > 0]
zero = [r for r in rows if r["count"] == 0]
none = [r for r in rows if r["count"] is None]
print(f"\nDELIVERED on refine ({len(ok)}):")
for r in sorted(ok, key=lambda x: -x["count"]):
    print(f"  {r['id']:>16} {r['q']:<28} count={r['count']:>3} chain={r['ms']}ms")
print(f"\nSTILL ZERO ({len(zero)}):")
for r in sorted(zero, key=lambda x: x["id"]):
    print(f"  {r['id']:>16} {r['q']:<28} chain={r['ms']}ms")
print(f"\nERROR ({len(none)}):")
for r in none:
    print(f"  {r['id']:>16} err={r['err'][:80]}")
json.dump(rows, open(OUT, "w"), indent=1)
print(f"saved {OUT}")
