#!/usr/bin/env python3
"""Walk the proxied nexa tree manually: card -> master via /proxy -> first
child -> response bytes. Prints everything."""
import json, os, re, subprocess, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7219
srv = subprocess.Popen(["node", "src/index.js"], cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot11.log", "w"), stderr=subprocess.STDOUT)
time.sleep(7)
try:
    def fetch(url, timeout=30):
        url = url.replace("https://127.0.0.1", "http://127.0.0.1")
        req = urllib.request.Request(url, headers={"X-Forwarded-Proto": "http"})
        t0 = time.time()
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read(), round((time.time() - t0) * 1000)
        except urllib.error.HTTPError as e:
            return e.code, e.read()[:300], round((time.time() - t0) * 1000)
        except Exception as e:
            return -1, str(e)[:200].encode(), round((time.time() - t0) * 1000)

    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/stream/movie/tt0371746.json?source_nexa=on",
                                 headers={"X-Forwarded-Proto": "http"})
    with urllib.request.urlopen(req, timeout=70) as r:
        d = json.load(r)
    streams = d.get("streams") or []
    nexa = [s for s in streams if "Nexa" in str(s.get("name", ""))]
    print(f"cards: {len(nexa)}")
    for s in nexa:
        name = str(s.get("name"))
        if "Nova" not in name: continue
        u = str(s["url"]).replace("https://127.0.0.1", "http://127.0.0.1")
        print("\n== card:", name[:60])
        st, body, ms = fetch(u)
        text = body.decode("utf-8", "replace")
        print(f"master via proxy: {st} {ms}ms first-100: {text[:100]!r}")
        # first child URL
        m = re.search(r"https?://[^\s]+", text)
        if not m:
            print("no child url found; body:", text[:400])
            break
        child = m.group(0)
        print("child:", child[:130])
        st2, body2, ms2 = fetch(child)
        t2 = body2.decode("utf-8", "replace")
        print(f"child via proxy: {st2} {ms2}ms len={len(t2)} head: {t2[:200]!r}")
        # then first segment if playlist
        if t2.strip().startswith("#EXTM3U"):
            seg = next((l for l in t2.splitlines() if l.strip() and not l.startswith("#")), "")
            print("segment:", seg[:130])
            if seg:
                st3, body3, ms3 = fetch(seg)
                print(f"segment: {st3} {ms3}ms bytes={len(body3)} head={body3[:20].hex()}")
        break
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()
