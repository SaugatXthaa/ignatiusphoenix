#!/usr/bin/env python3
"""Task 407 — lossless-ish logo recompression with display-size visual proof.

logo.png          512x512 P-mode  (favicon 16-32px, splash 84px, manifest logo)
logo-phoenix.png  256x256 RGB     (status.html brand box, displayed 40x40)

For every candidate (optimize / quantize-N) we compute the WORST-PIXEL delta
against the original at the sizes the asset is actually displayed at, plus the
full-size delta, and only a candidate whose rendering is visually identical
(mean delta < 1.0/255 AND max delta < 24/255 at every display size) is eligible.
Writes nothing — prints a decision table; the chosen files land only when run
with --apply.
"""
import io, sys
from PIL import Image, ImageChops

FILES = {
    "public/logo.png": [16, 32, 84, 512],      # favicon / splash / manifest
    "public/logo-phoenix.png": [40, 80, 256],  # status brand 40px, 2x HiDPI headroom
}

def load_rgba(path):
    return Image.open(path).convert("RGBA")

def encode(im, mode):
    """mode: ('opt',) | ('q', N) — returns PNG bytes."""
    out = io.BytesIO()
    if mode[0] == "opt":
        im.save(out, "PNG", optimize=True)
    else:
        q = im.quantize(colors=mode[1], method=Image.FASTOCTREE, dither=Image.Dither.NONE)
        q.save(out, "PNG", optimize=True)
    return out.getvalue()

def delta_at(orig_rgba, cand_bytes, size):
    """Mean + max per-channel delta of the two renderings at `size` px."""
    a = Image.open(io.BytesIO(cand_bytes)).convert("RGBA").resize((size, size), Image.LANCZOS)
    b = orig_rgba.resize((size, size), Image.LANCZOS)
    diff = ImageChops.difference(a, b)
    hist = diff.histogram()  # 4 bands × 256
    bands = [hist[i*256:(i+1)*256] for i in range(4)]
    n = size * size
    total = sum(sum(i * c for i, c in enumerate(band)) for band in bands)
    mean = total / (n * 4)
    mx = max(max(i for i, c in enumerate(band) if c) for band in bands)
    return mean, mx

def main():
    apply = "--apply" in sys.argv
    for path, sizes in FILES.items():
        orig = load_rgba(path)
        orig_bytes = open(path, "rb").read()
        print(f"\n== {path}  ({orig.size[0]}x{orig.size[1]}, {len(orig_bytes)/1024:.1f} KB) ==")
        candidates = [("opt", ("opt",))] + [(f"q{c}", ("q", c)) for c in (256, 128, 64)]
        best = None
        for name, mode in candidates:
            data = encode(orig, mode)
            kb = len(data) / 1024
            ds = []
            worst_ok = True
            for s in sizes:
                mean, mx = delta_at(orig, data, s)
                ds.append(f"{s}px d={mean:.2f}/m={mx}")
                if mean >= 1.0 or mx > 24:
                    worst_ok = False
            verdict = "VISUALLY-IDENTICAL" if worst_ok else "delta too high"
            print(f"  {name:6s} {kb:8.1f} KB  {'; '.join(ds)}  -> {verdict}")
            if worst_ok and (best is None or len(data) < len(best[1])):
                best = (name, data)
        if best:
            print(f"  CHOSEN: {best[0]}  {len(orig_bytes)/1024:.1f} KB -> {len(best[1])/1024:.1f} KB"
                  f"  (-{(1-len(best[1])/len(orig_bytes))*100:.0f}%)")
            if apply:
                open(path, "wb").write(best[1])
                print(f"  APPLIED -> {path}")
        else:
            print("  NO safe candidate — file left untouched")

if __name__ == "__main__":
    main()
