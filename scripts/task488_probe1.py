#!/usr/bin/env python3
"""Task 488 probe r1: production per-title reproduction + nexa runtime freshness.
Single-shot, explicit timeouts, top-level imports (sandbox-reap safe)."""
import json, sys, time
import urllib.request, urllib.parse

BASE = "https://ignatiusphoenix-7u20.onrender.com"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) task488-probe"}

def get(url, timeout=60, headers=None):
    req = urllib.request.Request(url, headers={**UA, **(headers or {})})
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
            return r.status, body, (time.time() - t0) * 1000
    except urllib.error.HTTPError as e:
        return e.code, e.read(), (time.time() - t0) * 1000
    except Exception as e:
        return None, str(e).encode(), (time.time() - t0) * 1000

def show_debug(source, qtype, qid, wait=15000):
    q = urllib.parse.urlencode({"type": qtype, "id": qid, "wait": wait, "full": 1})
    st, body, ms = get(f"{BASE}/debug/source/{source}?{q}", timeout=wait/1000 + 45)
    print(f"\n===== /debug/source/{source} {qtype} {qid} → HTTP {st} ({ms:.0f}ms) =====")
    try:
        d = json.loads(body)
        print("resolved id:", d.get("id"), "| type:", d.get("type"), "| count:", d.get("count"), "| dur:", d.get("durationMs"))
        for line in (d.get("logs") or [])[:14]:
            print("  log:", line[:220])
        urls = []
        for r in (d.get("results") or [])[:12]:
            m = r.get("meta") or {}
            u = r.get("url") or ""
            urls.append(u[:110])
            print(f"  card: server={m.get('serverName')} title={m.get('title','')[:80]}")
            print(f"        url: {u[:150]}")
        banned = sum(1 for u in urls if "nexa-banned" in u)
        if urls:
            print(f"  >> nexa-banned placeholder cards: {banned}/{len(urls)}")
        if d.get("error"): print("  error:", d.get("error"))
    except Exception as e:
        print("  parse fail:", e, "| body[:400]:", body[:400].decode("utf-8", "replace"))

def main():
    print("### 1. nexa runtime.json freshness (from SANDBOX ip)")
    st, body, ms = get("https://providers.nexa.mov/v1/runtime.json", timeout=15)
    print(f"  HTTP {st} ({ms:.0f}ms):", body[:300].decode("utf-8", "replace"))

    print("\n### 2. production per-title debug probes (REAL params)")
    show_debug("nexa", "movie", "tt0371746")
    show_debug("nexa", "series", "tmdb:1396:1:1")
    show_debug("atlantic", "movie", "tt0371746")
    show_debug("atlantic", "series", "tmdb:1396:1:1")

    print("\n### 3. production /stream (real user path) Iron Man")
    st, body, ms = get(f"{BASE}/stream/movie/tt0371746.json", timeout=90)
    print(f"  HTTP {st} ({ms:.0f}ms) bytes={len(body)}")
    try:
        d = json.loads(body)
        streams = d.get("streams", [])
        print(f"  total streams: {len(streams)}")
        bysrc = {}
        for s in streams:
            sid = (s.get("source") or (s.get("meta") or {}).get("sourceId") or "?")
            bysrc[sid] = bysrc.get(sid, 0) + 1
        interesting = {k: v for k, v in bysrc.items() if k in ("nexa", "atlantic", "moviesdrivev2", "onetouchtv")}
        print("  nexa/atlantic/moviesdrivev2/onetouchtv present:", interesting)
        print("  distinct sources:", len(bysrc))
        for s in streams:
            m = s.get("meta") or {}
            sid = m.get("sourceId") or s.get("source") or "?"
            if sid in ("nexa", "atlantic"):
                nm = s.get("name") or s.get("title") or ""
                print(f"   [{sid}] {nm[:90]}")
                print(f"        url: {(s.get('url') or '')[:150]}")
    except Exception as e:
        print("  parse fail:", e, "| head:", body[:300].decode("utf-8", "replace"))

if __name__ == "__main__":
    main()
