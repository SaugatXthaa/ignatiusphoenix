#!/usr/bin/env python3
"""Task 486 r1 round 3:
 A) stale nexa payload URLs (from round-1, ~15-20 min old) -> what do they return?
 B) /proxy segment latency profile (5 timed walks, edge host) = the buffering symptom.
 C) nexa anibridge mapping endpoint probe (r3 scope).
"""
import json, time, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
CTX = ssl.create_default_context()
R = {}

def get(url, timeout=45, headers=None, rng=None, read=65536):
    h = {"Accept": "*/*", "User-Agent": UA}
    if headers: h.update(headers)
    if rng: h["Range"] = rng
    req = urllib.request.Request(url, headers=h)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            return {"http": r.status, "ct": r.headers.get("content-type", ""), "ms": round((time.time()-t0)*1000), "body": r.read(read)}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", ""), "ms": round((time.time()-t0)*1000), "body": e.read(read)}
    except Exception as e:
        return {"http": -1, "ct": "", "ms": round((time.time()-t0)*1000), "body": str(e)[:200].encode()}

def kind(r):
    b = r.get("body") or b""
    if b[:7] == b"#EXTM3U": return "m3u8"
    if b[:15] == b"<!DOCTYPE html>" or b[:5] == b"<html" or b[:2] == b"<!": return "html"
    if b[:1] == b"\x47": return "mpegts"
    if b[:8] == b"\x89PNG\r\n\x1a\n": return "png-disguised"
    if not b: return "empty"
    return f"other({r.get('ct','')})"

# ---- A) stale nexa payload URLs ----
print("=== A) stale nexa payload URLs (round-1 captures) ===")
old = json.load(open("/tmp/task486_repro.json"))
stale = []
for c in old.get("nexa_f1", {}).get("cards", []):
    if c.get("rawUrl") and "transcode" in c.get("rawHost", ""):
        stale.append(c)
res_a = []
for c in stale:
    r = get(c["rawUrl"], timeout=25, headers={"Referer": c.get("q_referer") or "https://nexa.mov/"})
    row = {"host": c["rawHost"], "http": r["http"], "kind": kind(r), "ms": r["ms"], "age_min": "~20"}
    res_a.append(row)
    print(f"  [{c['rawHost']}] {r['http']}/{kind(r)} ms={r['ms']}")
    if row["kind"] == "html":
        head = (r["body"] or b"")[:300].decode("utf-8", "replace").replace("\n", " ")
        print(f"    html head: {head[:200]}")
        if "warp" in head.lower() or "vpn" in head.lower(): row["warp_text"] = True
R["stale"] = res_a

# ---- B) /proxy segment latency profile ----
print("=== B) /proxy timed walks (master->variant->segment), 5 rounds ===")
# fresh resolve
u = f"{PROD}/debug/source/nexa?type=movie&id=tmdb:911430&wait=26000&full=1"
r = get(u, timeout=90)
d = json.loads((r["body"] or b"{}").decode("utf-8", "replace"))
cards = []
for s in (d.get("results") or []):
    url = s.get("url") or ""
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    raw = (q.get("url") or [""])[0]
    if raw:
        cards.append({"cardUrl": url, "rawUrl": raw, "host": urllib.parse.urlparse(raw).netloc,
                      "referer": (q.get("referer") or [""])[0] or "https://nexa.mov/"})
print(f"  fresh cards: {[c['host'] for c in cards]}")
R["fresh_hosts"] = [c["host"] for c in cards]

target = next((c for c in cards if "transcode" in c["host"]), None) or (cards[0] if cards else None)
if target:
    profile = []
    for rnd in range(5):
        t0 = time.time()
        m = get(target["cardUrl"], timeout=45)
        if kind(m) != "m3u8":
            profile.append({"rnd": rnd+1, "master": f"{m['http']}/{kind(m)}", "ms": round((time.time()-t0)*1000)})
            continue
        body = (m["body"] or b"").decode("utf-8", "replace")
        var = next((l.strip() for l in body.splitlines() if l.strip() and not l.startswith("#")), "")
        v = get(urllib.parse.urljoin(PROD + "/", var) if var.startswith("/") else var, timeout=45)
        row = {"rnd": rnd+1, "master": f"{m['http']}/{m['ms']}ms", "variant": f"{v['http']}/{kind(v)}/{v['ms']}ms"}
        if kind(v) == "m3u8":
            vb = (v["body"] or b"").decode("utf-8", "replace")
            seg = next((l.strip() for l in vb.splitlines() if l.strip() and not l.startswith("#")), "")
            if seg:
                seg_url = seg if seg.startswith("http") else urllib.parse.urljoin((v.get and urllib.parse.urlparse(var).scheme and var or PROD), seg)
                s = get(seg_url, timeout=70, rng="bytes=0-2047")
                row["segment"] = f"{s['http']}/{kind(s)}/{s['ms']}ms len={len(s.get('body') or b'')}"
        row["total_ms"] = round((time.time()-t0)*1000)
        profile.append(row)
        print(f"  R{rnd+1}: {row}")
        time.sleep(1)
    R["seg_profile"] = profile

# ---- C) nexa anibridge mapping endpoint ----
print("=== C) nexa anibridge mapping endpoint ===")
mp = {}
for path in ("/v1/mapping/anilist-tmdb", "/v1/mapping", "/v1/anibridge"):
    u2 = f"https://providers.nexa.mov{path}"
    r2 = get(u2, timeout=15, headers={"Referer": "https://nexa.mov/"})
    body_head = (r2["body"] or b"")[:200].decode("utf-8", "replace")
    mp[path] = {"http": r2["http"], "ct": r2["ct"], "head": body_head}
    print(f"  {path}: {r2['http']} ct={r2['ct']} head={body_head[:120]}")
R["mapping"] = mp

print(json.dumps({k: (v if k != "seg_profile" else v) for k, v in R.items()}, indent=1, default=str)[:3000])
json.dump(R, open("/tmp/task486_repro3.json", "w"), indent=1, default=str)
print("saved -> /tmp/task486_repro3.json")
