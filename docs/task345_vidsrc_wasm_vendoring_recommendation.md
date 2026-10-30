# Task 345 — vidsrc WASM vendoring: formal recommendation (feasibility + security)

**Status:** DELIVERED — recommendation is **NO** for a static vendored pin; pin stays **deliberately unarmed**. The integrity bar is the shipped Task-338 worker stack + Task-339 observability. A conditional re-vendor gate is defined (§7).
**Supersedes:** the open run-11 fix-queue item "② vidsrc wasm vendor+pin+worker isolation" (the isolation half shipped in Task 338; the vendor+pin half is declined **by measurement**, per this document).
**Prior work this builds on:** Task 321 (wasm_url egress doctrine), Task 338 (worker isolation + pin bar), Task 339 (measured rotation + observability + fixtures). No code change ships with this document — none is needed; this closes the owed *decision record*.
**Verified on prod:** fresh rotation evidence pulled from `https://ignatiusphoenix-7u20.onrender.com` **today, on v1.9.140** (§6, Window C), plus a same-day second window (§6, Window D).

---

## 1. The ask, restated

"Consider vendoring the vidsrc wasm so the Task-338 pin bar arms automatically — evaluate feasibility + security and recommend **before** any implementation."

Vendoring means: fetch one live module from the vidsrc family, record its sha384 in a committed file (`src/vendor/vidsrc/wasm.sha384`), and let the already-shipped pin bar (`checkVendorPin`, vidsrcWasm.cjs:48) refuse any runtime bytes whose hash differs — the same integrity doctrine already applied to the stellar engine (`src/vendor/stellar/engine.{js,wasm}`, sha384-pinned, 2026-10-12 verified stable).

## 2. Verdict up front

| Question | Answer |
|---|---|
| Mechanically feasible to vendor? | **Yes** (one commit; the rung is reachable from our egress) |
| Safe / advisable to arm a static pin? | **NO — measured prod outage class** |
| Does the upstream rotate the module? | **Yes — per 5-minute decrypt window**, three distinct modules observed across two days (A, B, C/D below) |
| What ships instead? | Already shipped: worker-isolated, bounded, contract-gated decrypt + per-request sha384 observability (v1.9.135 → v1.9.140, live on prod) |
| When would this verdict flip? | Only when the trace lines prove sha384 **stable across ≥2 consecutive windows** (§7 gate) |

The core conflict is simple: **a pin is only sound for an immutable artifact.** The vidsrc decoder is the opposite of immutable — the upstream data API (`api.php`) hands every response a per-window `vs.wasm_url` whose `w=` token selects a *different module each window*. Pinning one window's hash fail-closes every later window. This was not predicted and then verified — it was **measured on prod**, then enshrined as a fixture that refuses to let a future naive vendor ship silently.

## 3. How the vidsrc wasm rung actually works (the mechanism the decision hinges on)

From the live-mapped chain (VidSrcMe.js header, Tasks 28/30/321/338):

1. `api.php` returns the stream manifest with `vs: { w, wasm_url }` — both fields are **upstream JSON**, i.e. attacker-influenced values from our threat-model perspective.
2. `data.stream_urls` is a ChaCha20 `nonce||ct` blob, re-encrypted **per 5-minute window**.
3. The wasm module at `wasm_url` (exports `alloc`/`memory`/`decrypt`) decrypts the blob into 1–3 `/pl/<gzip-blob>` HLS masters.
4. The `w=` query token on `wasm_url` selects the module for that window — **it changes per window**, and with it the module bytes.

So the wasm module is not a stable codec shipped once — it is **one rotating component of a windowed DRM scheme**, regenerated alongside the ciphertext it decrypts. Any static local copy is stale by construction within minutes.

## 4. Feasibility analysis

### 4.1 Mechanical feasibility — YES, trivial

- The Task-338 header documented the one-commit procedure: fetch live bytes on a healthy egress → `sha384` → commit `src/vendor/vidsrc/wasm.sha384` → the pin bar arms on next boot (no code change; `wasmPinStatus()` reads the file, `checkVendorPin()` enforces it pre-thread).
- Reachability is fine: the *data* API rungs need the got JA3 fingerprint (Task-210 doctrine; `vidsrcme.ru` TCP-refuses this sandbox), but the **wasm rung rides plain undici** and works from both our egress and Render — Window A was captured byte-identical from two different egress points via the Cloudflare front (`data.vidsrc.sh`).

### 4.2 Operational feasibility — NO, absurd by construction

- Rotation is per decrypt window (~5 min). Keeping a committed pin in lockstep would require a fetch→commit→push→Render-rebuild→redeploy cycle **every ≤5 minutes**, against a free-tier Render build that itself takes minutes. The pinned window would be dead before the deploy landed.
- There is no "vendor once" version to fall back to: three windows observed so far are three *different sizes* (6998B, 6968B, 7198B) — this is not cosmetic re-signing of identical bytes; the modules genuinely differ.
- Runtime-refresh vendoring (fetch new module, update local copy automatically) is **not vendoring** — it is the status quo with a cache. It provides zero integrity guarantee against the upstream we would be "pinning".

### 4.3 Provenance/licensing — nothing to attest

The module is an obfuscated, license-less binary from a piracy-adjacent upstream, with no repository, no release channel, and no integrity statement of its own. Vendoring its bytes into our repo would add a binary blob we cannot provenance-attest and would have to rotate forever (§4.2). By contrast, the stellar engine vendoring succeeded because that upstream's module **was** stable (sha384 re-verified equal weeks later) and its host relationship is understood.

### 4.4 The decisive measurement (why this is not a judgment call)

| Window | When | Bytes | sha384 (head) | `w=` token | Decrypted streams? |
|---|---|---|---|---|---|
| A | 2026-10-25, prod trace | **6998** | `40683dd5…90f5` | `w=5976253` | yes — 3 streams |
| B | 2026-10-25, ~5 min later | **6968** | `bd24e75b…d3` | (next window) | yes — 3 streams |
| C | 2026-10-25 (today), v1.9.140 trace | **7198** | `854824d3…491b` | `w=5976467` | yes |
| D | 2026-10-25 (today), 2nd probe (next window) | **6955** | `47155956…ed48` | `w=5976468` | yes — 3 streams, 3.6s |

All five observations (four distinct modules, four distinct sizes), plus the cross-egress byte-identical capture of Window A, are consistent with **one module per window, every window different**. The same-day C→D pair on v1.9.140 — consecutive `w=` tokens 5976467→5976468, different bytes both times — is the cleanest possible demonstration that this rotation is not an artifact of the earlier measurement. A committed hash from any one of them fail-closes the rest — the Task-339 fixture V② runs exactly this kill offline (pin armed with A's hash refuses B's valid module, fail-closed pre-thread) so the failure mode is enshrined, not anecdotal.

## 5. Security analysis

### 5.1 What vendoring would buy — and why the instinct is right elsewhere

The threat is real and was confirmed in run-1/run-11: `wasm_url` is attacker-influenced upstream JSON that used to drive a raw unguarded fetch + in-process compile. Pinning executable bytes against a committed hash is the correct doctrine **for immutable artifacts** — that is why stellar (`engine.js` + `engine.wasm`) and cinecat got pins. The instinct behind the vendoring ask is right; it fails here only because the artifact is not immutable.

### 5.2 The two ways a static pin fails against a rotating upstream — both unacceptable

1. **Fail-closed (what `checkVendorPin` actually does):** every post-pin window is refused → `decryptStreamUrls` returns `[]` → VidSrcMe + IMDBPlay honest-zero **within minutes of deploy**. Measured, fixture-pinned (V②). This is a self-inflicted prod outage.
2. **Fail-open (auto-adopt the new hash):** the pin becomes a recording device, not a gate — any bytes the upstream serves get blessed after the fact. This is security theater and strictly worse than today's setup (same trust, plus a misleading "pin=ARMED" log line).

There is no middle setting: rotation makes "match a committed hash" and "keep working" mutually exclusive.

### 5.3 What ships instead (already live on prod) — defense-in-depth on the same threat

The integrity bar for this rung does not rest on a pin; it is the **Task-338 stack**, every layer rotation-tolerant:

| Layer | Control | Kills |
|---|---|---|
| Transport | `wasm_url` egress doctrine (https + public name + DNS resolve-and-refuse) **and** `guardedProbeFetch` connect-time policy on the actual fetch (Task 338) | SSRF / private-network dialing via the upstream JSON field |
| Body | `boundedProbeBytes` 5MB cap (the old `arrayBuffer()` read the whole body pre-check — OOM window closed) | oversize-bomb read |
| Format | wasm magic-byte gate (`\0asm`) | non-wasm payloads |
| Execution | compile + instantiate + decrypt in a **dedicated worker thread**, parent hard-`terminate()`s at 8s → `[]` (fail-closed) | the run-11 45-byte import-free hostile module (blocks a compile **permanently** in-process; in the worker it only burns its own thread) |
| Contract | exports gate — `alloc` (fn) + `decrypt` (fn) + `memory` must exist, `nonce||ct` → plaintext at `ptr+12` | modules that pass magic but do something else |
| **Detection** | **Task-339 observability: every decrypt attempt logs `wasm sha384=<hex> bytes=<n> url=<u> pin=ARMED\|off`** into the request-scoped debug capture (VidSrcMe.js:92, IMDBPlay.js:183) | silent rotation / hostile swap — **visible per request** |

The last row is the honest replacement for the pin's *detection* value: a hostile or anomalous module swap is immediately visible as an unexpected sha384 in the trace (and it would still have to defeat the transport/size/magic/worker/contract stack to do damage). What we consciously accept is the *prevention* gap — we do compile gated, upstream-chosen bytes each window, but only inside a zero-import, contract-checked, 8s-terminable sandbox thread. That trade is the measured optimum: the alternative prevention (static pin) costs the sources entirely.

### 5.4 Residual risks, stated plainly

- **R-obs (low):** observability detects but does not block a *valid-contract* hostile module (e.g. a window module that decrypts correctly and also phones home from within wasm — no imports are allowed, so network egress from the module is impossible in practice; compute/DoS is bounded by the 8s terminate).
- **R-pin (none today):** the pin is unarmed, so no mismatch-refusal outage can occur; symmetrically, no hash-pinning protection exists — by measurement, none can, without killing the sources.
- **R-upstream (accepted):** if the family ever moves decryption behind Turnstile-style JS (the spreading class in memory §Turnstile doctrine), the whole chain goes report-only anyway — vendoring would not have helped.

## 6. Verification performed for THIS document (prod, v1.9.140, today)

1. **Window C (fresh):** `GET /debug/source/imdbplay?type=movie&id=tmdb:1081003` →
   `[vidsrcme-trace] [imdbplay] wasm sha384=854824d38434819921e00c80feda613d484e01f23c250b845806a4698727d41b59a4323c701753b69d45d69d35b0491b bytes=7198 url=https://data.vidsrc.sh/wasm.php?w=5976467&_=1792940128 pin=off`
   — a third distinct module (size **7198** ≠ 6998 ≠ 6968), pin correctly `off`, observability line live on v1.9.140. *(raw: `scripts/task346_wasm_windowC.json`, session-side)*
2. **Window D (second same-day probe, one window later):**
   `[imdbplay] wasm sha384=4715595640bf3fc6351934d75657d1936b2e4fa7dad89630b7ee5f6d7182e35a55325d8b54dacd24b7b4f7567843ed48 bytes=6955 url=https://data.vidsrc.sh/wasm.php?w=5976468&_=1792940473 pin=off`
   — a **fourth** distinct module (size **6955**), consecutive `w=` token, 3 streams decrypted in 3.6s. *(raw: `scripts/task346_wasm_windowD.json`, session-side)*
3. **Fixtures:** `scripts/task339_fixtures.mjs` re-run — V① rotation tolerance, V② the measured-pin kill, V③ observability wiring, V④ pin mechanics.
4. **No code changed** for this task; VERSION stays 1.9.140.

## 7. Recommendation (the decision record)

1. **R1 — DO NOT vendor a static `wasm.sha384` for the vidsrc family.** Keep `src/vendor/vidsrc/` absent; keep `pin=off`. This is the *measured* answer, not a deferment: arming is a proven prod-outage class.
2. **R2 — Keep the shipped bar as the integrity story** (worker isolation + bounds + contract gate + sha384 observability). It is rotation-tolerant and hostile-swap-visible; nothing further to ship.
3. **R3 — The only legitimate future arming path (gate, already recorded in the vidsrcWasm.cjs header):** prove the module hash **stable across ≥2 consecutive decrypt windows** from the `wasm sha384=` trace lines (two probes ≥5 min apart returning the same hash+size), *then* one-commit vendor + watch the next windows' traces for `pin=ARMED` **without** a `MISMATCH` warn. Any MISMATCH → un-arm again (revert the pin file) and re-record.
4. **R4 — If R3's gate ever passes, vendor bytes-style (stellar doctrine), not hash-only:** commit the module itself (small: 6.9–7.2KB) with its sha384, add a passive update-check that fetches the live module, hash-compares against the vendored copy, and raises a loud NOTICE on drift **without ever auto-adopting** — the exact pattern already running for `src/vendor/stellar`. Auto-adopting is R5-forbidden.
5. **R5 — Never auto-arm.** No "fetch-and-pin at runtime" shortcut: a pin chosen by the same upstream it guards against is not a pin. Pin files are human-committed, from prod trace evidence, only (Task-321/339 doctrine).
6. **R6 — Close the run-11 queue item as RESOLVED-BY-DECISION:** the isolation half shipped (Task 338); the vendor+pin half is declined by measurement (Tasks 339 + 345). The Task-338 "re-vendor procedure" comment remains intentionally present but its header verdict governs.

### Decision-gate table (when this verdict flips)

| Signal | Action |
|---|---|
| Trace hashes identical across ≥2 consecutive windows | Re-open vendoring under R3/R4 |
| Upstream starts serving a stable module behind a real release channel | Vendor bytes + sha384 (stellar doctrine) |
| `MISMATCH` warn ever appears while armed | Un-arm (revert pin), record, re-measure |
| Rotation stops / `wasm_url` disappears (plain `stream_urls`) | The rung itself is obsolete; pin question moot |

## 8. Evidence index

- **Source of truth (code):** `src/utils/vidsrcWasm.cjs` (pin bar :48, worker driver :73, observability helpers :122/:126, verdict header :17-33); `src/utils/vidsrcWasmDecryptWorker.cjs` (worker contract); `src/extractor/VidSrcMe.js:58-94` and `src/source/IMDBPlay.js:154-189` (guarded fetch + bounded bytes + magic + trace line).
- **Fixtures:** `scripts/task339_fixtures.mjs` (V①–V④; enshrines windows A/B bytes-by-construction).
- **Prod traces:** Window A/B 2026-10-25 (Task 339 record, memory §335); Window C/D 2026-10-25 v1.9.140 (this task, §6).
- **Precedent baseline:** `src/vendor/stellar/` (the vendoring pattern this declines to imitate, and the pattern to copy if R3 ever passes).
