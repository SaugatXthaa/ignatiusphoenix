#!/usr/bin/env python3
"""Task 487 r1: liveness probe of every pmor-provider upstream, from the
sandbox AND from prod egress (/debug/rawfetch). GET-only rung."""
import json, urllib.request, urllib.error, urllib.parse, ssl

PROD = "https://ignatiusphoenix-7u20.onrender.com"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
CTX = ssl.create_default_context()
R = {}

def get(url, timeout=20, hdrs=None):
    h = {"User-Agent": UA, "Accept": "*/*"}
    if hdrs: h.update(hdrs)
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
            body = r.read(1500)
            return {"http": r.status, "ct": r.headers.get("content-type", ""), "head": body[:220].decode("utf-8", "replace")}
    except urllib.error.HTTPError as e:
        return {"http": e.code, "ct": e.headers.get("content-type", ""), "head": e.read(220).decode("utf-8", "replace")}
    except Exception as e:
        return {"http": -1, "head": str(e)[:160]}

def rawfetch(url, referer=None):
    u = f"{PROD}/debug/rawfetch?maxbytes=2048&url={urllib.parse.quote(url, safe='')}"
    if referer: u += "&referer=" + urllib.parse.quote(referer, safe='')
    r = get(u, timeout=40)
    try:
        d = json.loads((r.get("head", "") + "…").encode() and open("/dev/null").read() or "{}")
    except Exception:
        pass
    # parse properly from the head json
    try:
        d = json.loads(r["head"][:r["head"].rfind("}")+1]) if r["http"] == 200 else {}
        return {"proxy_http": r["http"], "status": d.get("status"), "body_head": str(d.get("body", d.get("text", "")))[:180]}
    except Exception:
        return {"proxy_http": r["http"], "raw": r["head"][:180]}

CASES = [
    ("videasy-seed", "https://api.speedracelight.com/seed?mediaId=911430",
     {"Origin": "https://player.videasy.net", "Referer": "https://player.videasy.net/", "Accept": "application/json, text/plain, */*"}),
    ("dahmer-dir", "https://a.111477.xyz/movies/Iron%20Man%20(2008)/", {"Referer": "https://a.111477.xyz/"}),
    ("dahmer-worker", "https://p.111477.xyz/", {"Referer": "https://a.111477.xyz/"}),
    ("streamflix-data", "https://api.streamflix.app/data.json", {"Accept": "application/json, */*", "Accept-Language": "en-US,en;q=0.9"}),
    ("streamflix-config", "https://api.streamflix.app/config/config-streamflixapp.json", {"Accept": "application/json, */*"}),
    ("vaplayer-api", "https://streamdata.vaplayer.ru/api.php?imdb=tt0371746&type=movie",
     {"Referer": "https://nextgencloudfabric.com/embed/movie/tt0371746", "Origin": "https://nextgencloudfabric.com"}),
    ("hdghartv-search", "https://hdghartv.cc/api/search?q=Iron%20Man", {"Referer": "https://hdghartv.cc/", "Accept": "application/json, */*"}),
    ("onetouch-search", "https://api3.devcorp.me/vod/search?keyword=Iron%20Man", {"Referer": "https://onetouchtv.xyz/"}),
    ("zxc-portal", "https://zxcstream.xyz", {}),
    ("zxc-r1", "https://r1.zxcstream.xyz/backend/token", {}),
]

for name, url, hdrs in CASES:
    sb = get(url, hdrs=hdrs)
    R[name] = {"sandbox": sb}
    print(f"[{name}] sandbox: {sb['http']} {sb['ct'][:24]} | {sb['head'][:90].replace(chr(10),' ')}")

json.dump(R, open("/tmp/task487_liveness.json", "w"), indent=1)
print("saved -> /tmp/task487_liveness.json")
