#!/usr/bin/env python3
"""Task 485: nexa full local verification in ONE process (sandbox reaps
background procs between calls). Boots the addon, resolves the real /stream
cards for movie + series + anime, then ffmpeg-extracts 5s through the /proxy
wrap and reports per-card playability."""
import json, os, subprocess, sys, time, urllib.request

REPO = "/home/z/my-project/phoenix-analysis"
PORT = 7214
OUTDIR = "/home/z/my-project/tmp_nexa"
os.makedirs(OUTDIR, exist_ok=True)

srv = subprocess.Popen(
    ["node", "src/index.js"],
    cwd=REPO,
    env={**os.environ, "PORT": str(PORT), "HOST": "127.0.0.1"},
    stdout=open("/tmp/nexa_boot9.log", "w"), stderr=subprocess.STDOUT,
)
time.sleep(7)
try:
    def get(path, timeout=70):
        t0 = time.time()
        req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}",
                                     headers={"X-Forwarded-Proto": "http"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r), round((time.time() - t0) * 1000)

    def extract(u, out, secs=5):
        cmd = ["ffmpeg", "-y", "-loglevel", "error",
               "-headers", "X-Forwarded-Proto: http\r\n",
               "-protocol_whitelist", "file,http,https,tcp,tls,crypto,data",
               "-allowed_extensions", "ALL",
               "-i", u.replace("https://127.0.0.1", "http://127.0.0.1"),
               "-t", str(secs), "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", out]
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=80)
        ok = os.path.exists(out) and os.path.getsize(out) > 10000
        return ok, (p.stderr or "").strip().splitlines()[-1][:140] if p.stderr else ""

    verdicts = {}
    cases = [
        ("movie", "tt0371746", "Iron Man"),
        ("series", "tmdb:1399:1:1", "GoT S1E1"),
        ("series", "tmdb:127532:1:1", "Solo Leveling S1E1"),
    ]
    for typ, iid, label in cases:
        q = f"source_nexa=on" + ("" if typ == "movie" else "")
        d, ms = get(f"/stream/{typ}/{iid}.json?{q}")
        streams = d.get("streams") or []
        nexa = [s for s in streams if "Nexa" in str(s.get("name", "")) + str(s.get("title", ""))]
        print(f"\n== {label}: {len(nexa)} nexa cards ({ms}ms, total {len(streams)})")
        ok_cards = 0
        for i, s in enumerate(nexa):
            name = str(s.get("name", ""))[:66]
            u = str(s.get("url", ""))
            out = f"{OUTDIR}/{label.replace(' ', '_')}_{i}.mp4"
            try:
                ok, note = extract(u, out)
            except Exception as e:
                ok, note = False, str(e)[:140]
            ok_cards += 1 if ok else 0
            print(f"   [{'PLAY' if ok else 'fail'}] {name}  {note}")
        verdicts[label] = {"cards": len(nexa), "playable": ok_cards}

    print("\n=== VERDICT:", json.dumps(verdicts))
finally:
    srv.terminate()
    try:
        srv.wait(timeout=5)
    except Exception:
        srv.kill()
