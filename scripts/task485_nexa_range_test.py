#!/usr/bin/env python3
"""Compare variant-child fetch through /proxy: no Range vs Range: bytes=0-."""
import json, os, re, subprocess, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7224
srv = subprocess.Popen(["node", "src/index.js"], cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot13.log", "w"), stderr=subprocess.STDOUT)
time.sleep(7)

def fetch(url, timeout=30, extra=None):
    url = url.replace("https://127.0.0.1", "http://127.0.0.1")
    h = {"X-Forwarded-Proto": "http"}
    if extra: h.update(extra)
    req = urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()[:120]
    except Exception as e:
        return -1, str(e)[:120].encode()

try:
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/stream/movie/tt0371746.json?source_nexa=on",
                                 headers={"X-Forwarded-Proto": "http"})
    with urllib.request.urlopen(req, timeout=70) as r:
        d = json.load(r)
    nexa = [s for s in (d.get("streams") or []) if "Nexa" in str(s.get("name", ""))]
    nova = next(s for s in nexa if "Nova" in str(s.get("name")))
    master_url = str(nova["url"])
    st, body = fetch(master_url)
    text = body.decode("utf-8", "replace")
    print(f"master: {st}, len={len(text)}")
    child = re.search(r"https?://[^\s]+", text).group(0)
    for label, extra in [("no-range", None), ("range", {"Range": "bytes=0-"}), ("range-again", {"Range": "bytes=0-"})]:
        st2, b2 = fetch(child, extra=extra)
        head = b2[:90]
        print(f"child[{label}]: {st2} len={len(b2)} head={head!r}")
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()
