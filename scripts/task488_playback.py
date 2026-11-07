#!/usr/bin/env python3
"""Task 488 probe r2: playback-path measurements.
1) Atlantic Helios card THROUGH production /proxy (what the player does):
   6 spaced fetches -> 200/403 rate through the Task-486 WAF ladder.
2) Atlantic Aphrodite DIRECT url from the sandbox (ip-binding check).
3) What the WAF 403 body actually is (splash text?) via the proxy."""
import json, time
import urllib.request, urllib.parse

BASE = "https://ignatiusphoenix-7u20.onrender.com"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"}

def get(url, timeout=45, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(3000), (time.time() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, e.read(3000), (time.time() - t0) * 1000
    except Exception as e:
        return None, str(e).encode(), (time.time() - t0) * 1000

# 1) fresh debug probe -> extract the two atlantic card urls (retry: upstream weather)
print("### fresh atlantic debug probe for card urls (up to 5 attempts)")
d = {}
helios = aphro = None
for attempt in range(5):
    q = urllib.parse.urlencode({"type": "movie", "id": "tt0371746", "wait": 15000, "full": 1})
    st, body, ms = get(f"{BASE}/debug/source/atlantic?{q}", timeout=60)
    try:
        d = json.loads(body)
    except Exception:
        d = {}
    cards = [r.get("url") for r in (d.get("results") or [])]
    helios = next((u for u in cards if "transcode.cfd" in u), None)
    aphro = next((u for u in cards if "totallyacdn" in u), None)
    print(f"  attempt {attempt+1}: HTTP {st} count={d.get('count')} helios={bool(helios)} aphro={bool(aphro)}")
    if helios and aphro:
        break
    time.sleep(3)
print("  helios (proxy-wrapped):", (helios or "none")[:130])
print("  aphrodite (direct):   ", (aphro or "none")[:130])
if d.get("logs"):
    for line in d["logs"][-4:]:
        print("   log:", line[:180])

if helios:
    print("\n### 1. Helios via production /proxy x6 (2s apart) — player's exact path")
    stats = {"ok": 0, "403": 0, "other": 0}
    for i in range(6):
        st, body, ms = get(helios, timeout=45)
        kind = "ok" if st == 200 else ("403" if st == 403 else "other")
        stats[kind] += 1
        head = body[:120].decode("utf-8", "replace").replace("\n", " ")
        print(f"   #{i+1}: HTTP {st} ({ms:.0f}ms) body[:120]: {head}")
        time.sleep(2)
    print("   stats:", stats)

if aphro:
    print("\n### 2. Aphrodite DIRECT from sandbox (fresh payload, 2 fetches)")
    for i in range(2):
        st, body, ms = get(aphro, timeout=30)
        print(f"   #{i+1}: HTTP {st} ({ms:.0f}ms) body[:100]: {body[:100].decode('utf-8','replace')}")

print("\n### 3. upstream iad-01.transcode.cfd from SANDBOX ip (fresh data token)")
if helios:
    inner = urllib.parse.parse_qs(urllib.parse.urlparse(helios).query).get("url", [None])[0]
    if inner:
        st, body, ms = get(inner, timeout=30)
        print(f"   direct upstream: HTTP {st} ({ms:.0f}ms) body[:120]: {body[:120].decode('utf-8','replace')}")
