#!/usr/bin/env python3
"""Task 488 post-deploy production verification on live 1.9.284.
Verifies: Atlantic aphrodite cards ship WRAPPED and play through /proxy;
nexa ships zero banned-placeholder cards; /stream real path healthy."""
import json, time, urllib.request, urllib.parse

BASE = "https://ignatiusphoenix-7u20.onrender.com"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"}

def get(url, timeout=60, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(), (time.time() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, e.read(), (time.time() - t0) * 1000
    except Exception as e:
        return None, str(e).encode(), (time.time() - t0) * 1000

def debug_probe(src, typ, qid, wait=15000):
    q = urllib.parse.urlencode({"type": typ, "id": qid, "wait": wait, "full": 1})
    st, body, ms = get(f"{BASE}/debug/source/{src}?{q}", timeout=wait / 1000 + 45)
    try:
        return json.loads(body), st, ms
    except Exception:
        return {"parse_error": body[:200].decode("utf-8", "replace")}, st, ms

print("### health")
st, body, _ = get(f"{BASE}/health", timeout=20)
h = json.loads(body)
print(f"  version={h.get('version')} uptime={h.get('uptime', 0):.0f}s")

results_ok = True

# ── Atlantic: wrapped cards + play-through ──────────────────────────────
for label, typ, qid in [("Iron Man (movie)", "movie", "tt0371746"), ("GoT S1E1 (series)", "series", "tmdb:1396:1:1")]:
    d, st, ms = debug_probe("atlantic", typ, qid)
    cards = d.get("results") or []
    helios = [r for r in cards if "transcode.cfd" in r.get("url", "")]
    aphro = [r for r in cards if "totallyacdn" in r.get("url", "")]
    print(f"\n### atlantic {label}: count={d.get('count')} helios={len(helios)} aphro={len(aphro)} ({ms:.0f}ms)")
    for line in (d.get("logs") or [])[-3:]:
        print("   log:", line[:150])
    for r in aphro:
        u = r["url"]
        wrapped = "/proxy?url=" in u
        print(f"   APHRO: wrapped={wrapped} url={u[:110]}")
        if not wrapped:
            results_ok = False
            print("   !! FAIL: aphrodite card UNWRAPPED")
        else:
            # play it exactly like a player: fetch the proxied master from prod
            for i in range(3):
                st2, body2, ms2 = get(u, timeout=45)
                head = body2[:60].decode("utf-8", "replace").replace("\n", " ")
                print(f"      play#{i+1}: HTTP {st2} ({ms2:.0f}ms) {head}")
                if st2 == 200 and body2[:7] == b"#EXTM3U":
                    break
                time.sleep(2)
            if not (st2 == 200 and body2[:7] == b"#EXTM3U"):
                results_ok = False
                print("      !! FAIL: wrapped aphrodite card not playable this round")
    for r in helios:
        u = r["url"]
        print(f"   HELIOS: wrapped={'/proxy?url=' in u} url={u[:110]}")

# ── Nexa: zero banned placeholders ──────────────────────────────────────
for label, typ, qid in [("Iron Man (movie)", "movie", "tt0371746"), ("GoT S1E1 (series)", "series", "tmdb:1396:1:1")]:
    d, st, ms = debug_probe("nexa", typ, qid)
    cards = d.get("results") or []
    banned = [r for r in cards if "nexa-banned" in r.get("url", "")]
    real = [r for r in cards if "nexa-banned" not in r.get("url", "")]
    print(f"\n### nexa {label}: count={d.get('count')} banned={len(banned)} real={len(real)} ({ms:.0f}ms)")
    for line in (d.get("logs") or [])[-4:]:
        print("   log:", line[:160])
    if banned:
        results_ok = False
        print("   !! FAIL: banned placeholder cards shipped")

# ── /stream real user path ──────────────────────────────────────────────
print("\n### /stream movie tt0371746 (real path)")
st, body, ms = get(f"{BASE}/stream/movie/tt0371746.json", timeout=90)
try:
    d = json.loads(body)
    streams = d.get("streams", [])
    names = [s.get("name", "") for s in streams]
    print(f"  HTTP {st} total={len(streams)} atlantic={sum('Atlantic' in n for n in names)} nexa={sum('Nexa' in n for n in names)} ({ms:.0f}ms)")
except Exception as e:
    results_ok = False
    print("  !! parse fail:", e)

print("\n=========================")
print("VERIFY:", "ALL GREEN" if results_ok else "FAILURES PRESENT (see above)")
