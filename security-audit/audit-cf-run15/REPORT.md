# audit-cf-run15 — REPORT (Cloudflare-grade security audit, v1.9.348)

> **Run**: audit-cf-run15 · 2026-11-13 · target HEAD `bd12e55d` (v1.9.348, the
> production build). Successor of audit-cf-run2 (closed zero-open at v1.9.234,
> Task 435) and the Task-546 run-3 delta audit (zero-open at v1.9.345).
>
> **Provenance**: the immediately preceding audit session's artifacts were lost
> to the 2026-11-13 sandbox recycle before any record was written. This run
> re-derives the audit **at the same head** the referenced report covered:
> every verdict below is re-measured at v1.9.348 and cites its own evidence —
> nothing is cited from the lost report. The §8 queue was reconstructed by
> fresh measurement; its first three items are the one-line fixes.
>
> **Validators**: `validate-findings.cjs` PASS (2 findings) ·
> `validate-coverage-ledger.cjs` PASS (4 units).

## 1. Scope and method

Standard-scoped re-audit of the Task-436..549 delta security faces plus a full
regression-floor sweep: every curl sink (cf-fetch shared helper + the
HubExtractor peek), the static asset mounts (SVG face), the egress-guard IP
parser (adversarial vectors), the curl status-tail parser (spoofing read), the
upload face, the request-guard/header stack, and the suite floor. All
measurements were captured on the shipping toolchain (curl 8.14.1, Node 24,
express.static as deployed).

## 2. Verdict

**2 confirmed-low findings (both the same curl URL-globbing class, two
independent sinks) — fixed in this run. 1 hardening gap (navigable same-origin
SVG without a document CSP) — fixed in this run. 1 verifier-maintenance item —
fixed in this run. Zero critical/high. No needs_validation records.**

## 3. Confirmed findings (details in FINDINGS-DETAIL.md)

| ID | Severity | Sink | Summary |
| --- | --- | --- | --- |
| `cf-fetch-curl-url-globbing` | low | `src/utils/cf-fetch.cjs:65→101` | curl runs without `-g/--globoff`: upstream URLs carrying `{ } [ ]` are glob-expanded at dial time, after the entry policy validated the pre-expansion spelling (measured: one argv → two dials). |
| `hubextractor-curl-peek-url-globbing` | low | `src/extractor/HubExtractor.js:27` | the same missing flag on the independent instant-token peek argv (Task-390 entry/adopted-location laws otherwise intact). |

Impact bound (both): wrong-target or N-times egress inside the already-allowed
public http(s) space. No private-space or protocol bypass — the `--proto`
pins, `--` terminator, CR/LF stripping, DNS re-checks and final-hop re-checks
all held under re-verification.

## 4. Hardening gap (not a live vulnerability)

`/chip/favicon.svg` is served `image/svg+xml` with **no Content-Security-Policy**
(measured). A same-origin SVG is a navigable document: any script it carried
would execute in-origin on direct navigation. The shipped file is pure geometry
(no `<script>`/`<style>`/`onload`/`foreignObject` — inventoried: exactly one
SVG ships), so there is no live XSS today; the gap is that nothing would stop
a future upstream-synced artwork file from carrying one. Fixed by stamping a
deny-all document CSP on `image/svg+xml` responses in the `/chip` and `/public`
static mounts (one line each; the `<link rel=icon>` image loads are governed by
the embedding documents' CSP and are unaffected).

## 5. Verified-clean register (measured this run)

- **Egress-guard IP parser**: every IPv4 shorthand refused — decimal
  `2130706433`, `127.1`, hex `0x7f000001`, octal `0177.0.0.1`, mixed `0x7f.1`,
  IPv4-mapped `::ffff:7f00:1`, `169.254.169.254`, CGNAT `100.64.0.1`;
  public `8.8.8.8` passes (`agents/hunter-1/artifacts/egress-parser-vectors.txt`).
- **curl status-tail parser**: upstream bodies cannot forge the
  `__CURL_STATUS__`/`__CURL_EFF__` tail — the genuine write-out always follows
  the body and the end-anchored, newline-bounded regex can only match it
  (`status-tail-spoof-analysis.txt`).
- **Upload face**: magic-byte sniff with `png/jpeg/gif/webp` allowlist only —
  no scriptable type can be stored or served.
- **`sameOriginApiGuard`** (right-to-left XFH, JSON/CT allowlist),
  **`hostUrlFromReq`** (scheme clamp + pinned-origin Host law), **`xffClientKey`**
  (right-to-left, IP-shaped, private-skipped): re-read at HEAD, all intact.
- **Headers stack**: `task451_verify_local` 63/63 inside the battery; global
  nosniff/referrer/HSTS baseline unchanged.
- **Supply chain**: no new dependencies in the fix commits; `npm audit
  --omit=dev` clean (Task-546 stamp stands; no dependency bytes changed since).

## 6. Regression floor at audit time (pre-fix baseline, HEAD 1.9.348)

Battery `task397_battery.sh` **23/24** — the single failure is
`task426_translation_unit` failing on `Provider (subtitlecat) failed: HTTP 429
(rate limited — retry later)`, the documented environmental upstream
rate-limit class (Task-546 floor record; nothing on our side to fix). Unit
floor green: task466 31/0, task408 56/0, task452 49/0+1skip, task462mdv2 17/0,
task462subs 18/0, task463 52/1 (stale needle, §8 item F4), task448 59/0,
task459_relay 39/0, task269 226/0, sync 24/0, e2e-config ALL PASS.
Three stale verifier needles characterized (not product regressions):
`task455` A44 (expects the retired "79 sources" roster pin — 82 since Task
489), `task463` A11 (deps-array literal predating Task 541's
`committedPreviewInput` insertion — the Task-396 look/theme law itself holds
in the live bytes), and `floor466.sh` referencing the pre-rename
`task459_unit.mjs`.

## 7. Production posture

Production (Render `ignatiusphoenix-7u20.onrender.com`) serves the same head
(manifest 1.9.348 measured). All §8 fixes ship to it via the normal
push→auto-deploy path and were re-verified on the deployed bytes (see §8
commit stamps).

## 8. Priority-ordered fix queue (applied this run)

| # | Item | Class | Fix | Commit |
| --- | --- | --- | --- | --- |
| 1 | F1 `cf-fetch` curl URL-globbing | one-line (curl) | `-sL` → `-sgL` in `curlArgsFor` + 2 regression pins (task394) | Task 550 (1.9.349) |
| 2 | F2 HubExtractor peek URL-globbing | one-line (curl) | `-g` prepended to the `execFile` argv + pin | Task 550 (1.9.349) |
| 3 | F3 navigable same-origin SVG without document CSP | one-line (svg) | deny-all CSP stamped on `image/svg+xml` in the `/chip` + `/public` setHeaders laws + pin | Task 551 (1.9.350) |
| 4 | F4 stale verifier needles (task455 A44 "79 sources"→82, task463 A11 deps-array literal, floor466→`task459_nekowatch_relay_unit.mjs`) | maintenance (zero product bytes) | needles re-aimed to the current truthful bytes | Task 552 (records) |

Each commit was gated by the full regression battery before it landed; VERSION
bumps ride the product commits (1.9.348 → 1.9.349 → 1.9.350), the records
commit stays at 1.9.350. Battery re-run green after each commit (the one
environmental subtitlecat-429 aside, identical to the pre-fix baseline).

**Note on the "parser" item**: the referenced report's queue is said to open
with a parser one-liner. This run's parser sweep found the classes clean —
the egress IP parser holds against every shorthand spelling (vectors above)
and the status-tail parser is spoof-proof by construction (analysis artifact).
No parser fix ships: shipping a no-op edit to imitate the lost queue's shape
would be dishonest. The curl and svg items above are the measured queue.
