#!/usr/bin/env python3
"""Task 485: focused immediate-extract test. Fresh resolve -> extract card 1
immediately (payload TTL window), 3 rounds; per-card proxy-level step checks."""
import json, os, subprocess, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7221
OUTDIR = "/home/z/my-project/tmp_nexa"
os.makedirs(OUTDIR, exist_ok=True)

srv = subprocess.Popen(["node", "src/index.js"], cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot12.log", "w"), stderr=subprocess.STDOUT)
time.sleep(7)

def fetch_bytes(url, timeout=30):
    url = url.replace("https://127.0.0.1", "http://127.0.0.1")
    req = urllib.request.Request(url, headers={"X-Forwarded-Proto": "http"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()[:80]
    except Exception as e:
        return -1, str(e)[:80].encode()

def extract(u, out, secs=5):
    cmd = ["ffmpeg", "-y", "-loglevel", "error",
           "-headers", "X-Forwarded-Proto: http\r\n",
           "-protocol_whitelist", "file,http,https,tcp,tls,crypto,data",
           "-allowed_extensions", "ALL",
           "-allowed_segment_extensions", "ALL",
           "-i", u.replace("https://127.0.0.1", "http://127.0.0.1"),
           "-t", str(secs), "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", out]
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
    ok = os.path.exists(out) and os.path.getsize(out) > 50000
    last = (p.stderr or "").strip().splitlines()[-1][:120] if (p.stderr or "").strip() else ""
    return ok, last

try:
    for round_no in (1, 2, 3):
        with urllib.request.urlopen(
            urllib.request.Request(f"http://127.0.0.1:{PORT}/stream/movie/tt0371746.json?source_nexa=on",
                                   headers={"X-Forwarded-Proto": "http"}), timeout=70) as r:
            d = json.load(r)
        streams = d.get("streams") or []
        nexa = [s for s in streams if "Nexa" in str(s.get("name", ""))]
        print(f"\n== round {round_no}: {len(nexa)} cards")
        for i, s in enumerate(nexa[:2]):  # first 2 cards only — inside TTL window
            name = str(s.get("name", ""))[:60]
            u = str(s.get("url", ""))
            # proxy-level step check: master
            st, body = fetch_bytes(u)
            master_ok = st == 200 and body[:7] == b"#EXTM3U"
            out = f"{OUTDIR}/imm_{round_no}_{i}.mp4"
            try:
                ok, note = extract(u, out)
            except Exception as e:
                ok, note = False, str(e)[:120]
            print(f"  [{'PLAY' if ok else 'fail'}] master={'OK' if master_ok else st} | {name} | {note}")
        time.sleep(1)
finally:
    srv.terminate()
    try: srv.wait(timeout=5)
    except Exception: srv.kill()
