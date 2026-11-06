#!/usr/bin/env python3
"""Task 485: per-source live census via /debug/source (gate-bypassed real chain).
Answers the owner's 'most of the sources are not returning any streams'.
Movie id: Iron Man tt0371746 (census standard). Records count/durationMs/error."""
import json, time, urllib.request, urllib.error, urllib.parse
from concurrent.futures import ThreadPoolExecutor

PROD = "https://ignatiusphoenix-7u20.onrender.com"
OUT = "/tmp/task485_census.json"
WAIT = 20000  # generous per-source wait; /debug/source runs the real chain

def status_sources():
    with urllib.request.urlopen(PROD + "/api/status", timeout=40) as r:
        d = json.load(r)
    return d.get("version"), d.get("providers", {})

def probe(sid):
    url = f"{PROD}/debug/source/{sid}?type=movie&id=tt0371746&wait={WAIT}&full=0"
    t0 = time.time()
    try:
        with urllib.request.urlopen(url, timeout=WAIT/1000 + 70) as r:
            d = json.load(r)
        return {"id": sid, "http": 200, "count": d.get("count"), "ms": d.get("durationMs"),
                "err": (d.get("error") or "")[:90], "wall": round(time.time()-t0)}
    except urllib.error.HTTPError as e:
        return {"id": sid, "http": e.code, "count": None, "ms": None, "err": e.read()[:90].decode('utf-8','replace'), "wall": round(time.time()-t0)}
    except Exception as e:
        return {"id": sid, "http": -1, "count": None, "ms": None, "err": str(e)[:90], "wall": round(time.time()-t0)}

ver, provs = status_sources()
ids = sorted(provs.keys())
print(f"census over {len(ids)} sources, v{ver}", flush=True)

t0 = time.time()
with ThreadPoolExecutor(max_workers=5) as ex:
    rows = list(ex.map(probe, ids))
print(f"census done in {round(time.time()-t0)}s", flush=True)

delivered = [r for r in rows if isinstance(r["count"], int) and r["count"] > 0]
zero = [r for r in rows if r["count"] == 0]
err = [r for r in rows if r["http"] != 200 or (r["err"] and r["count"] is None)]
none_ct = [r for r in rows if r["count"] is None and r["http"] == 200]

print(f"\nDELIVERED {len(delivered)}/{len(ids)}:")
for r in sorted(delivered, key=lambda x: -x["count"]):
    print(f"  {r['id']:>16} count={r['count']:>3} chain={r['ms']}ms")
print(f"\nZERO after {WAIT}ms wait ({len(zero)}):")
for r in sorted(zero, key=lambda x: x['id']):
    print(f"  {r['id']:>16} chain={r['ms']}ms err={r['err'][:60]}")
print(f"\nERROR/HTTP!=200 ({len(err)}):")
for r in sorted(err, key=lambda x: x['id']):
    print(f"  {r['id']:>16} http={r['http']} err={r['err'][:70]}")
print(f"\nNULL-count 200s ({len(none_ct)}):")
for r in sorted(none_ct, key=lambda x: x['id']):
    print(f"  {r['id']:>16} body_keys_err={r['err'][:70]}")

mon = {k: v.get("status") for k, v in provs.items()}
json.dump({"version": ver, "rows": rows, "monitor": mon}, open(OUT, "w"), indent=1)
print(f"saved {OUT}")
