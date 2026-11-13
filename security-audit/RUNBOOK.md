# Security Audit Runbook — PhoeniX addon (recurring practice, user-ordered)

The Cloudflare **security-audit skill** lives in this repo at `security-audit/`
(copied from https://github.com/cloudflare/security-audit-skill — MIT). It
turns a coding agent into a structured vulnerability auditor: recon →
coverage-ledger hunting waves → adversarial candidate validation →
schema-validated findings → independent record verification → reports. The
two zero-dependency validators (`validate-findings.cjs`,
`validate-coverage-ledger.cjs`) self-test green on Node 24 (34/0 and 31/0).

## Cadence (the "time to time" contract)

| Trigger | Action |
|---|---|
| ~every 10 tasks, or after ANY change to routing/auth/proxy/upload/account code | `quick`-profile run (like run-1: ~9 agents, ≤1 hour) |
| every config-version bump (manifest major/minor) | `standard` profile run |
| whenever a new public endpoint or scraper transport (exec/vm/child_process) is added | IMMEDIATE focused hunt on that surface |
| after every run | prior `findings.json` + `coverage-ledger.json` become the prior-run input — carry confirmed records, revalidate changed source, close gaps |

## How to run (agent instructions)

1. **Output dir**: `/home/z/my-project/security-audit-runs/phoenix-analysis/run-<N>/` (outside the repo, inside the project base). NEVER inside the repo.
2. Read `security-audit/SKILL.md` first (operating modes, evidence bar, anti-patterns), then `RECONNAISSANCE.md` (ledger unit format + RFC 3986 canonical refs).
3. `quick` profile: subsystem ref is the fixed `profile/quick/all-in-scope-subsystems`; ONE hunter wave + ONE final coverage critic; one fresh verifier per candidate (verifier ≠ hunter, always).
4. Artifacts per run: `run-metadata.json`, `architecture.md`, `coverage-ledger.json` (+ validate with the ledger validator), `findings.json` (+ validate with the findings validator), `REPORT.md`, `FINDINGS-DETAIL.md`, `NEEDS-VALIDATION.md`. Both validators MUST pass before reporting.
5. Hard rules: static source review + harmless local fixtures only — NO live probing of the deployed instance, NO target-controlled execution, NO network. Line numbers re-derived by the verifier (hunter numbers are provisional). needs_validation carries NO severity.
6. **Fixes happen AFTER the run** as a separate source commit (the audit describes; the maintainer applies), followed by the full regression battery (task100/141/124/143/99b/247/246/244/245/241/250 suites) and a prod verify.

## Run history

| Run | Date | Source ref | Profile | Result |
|---|---|---|---|---|
| run-1 | 2026-10-12 | 46258c0 (1.8.6) | quick | 3 critical / 3 high / 8 medium confirmed, 4 needs_validation → ALL fixed in the 1.8.7 commit; artifacts at `security-audit-runs/phoenix-analysis/run-1/` |
| run-2 | 2026-10-12 | 24b8c13 (1.8.7) | quick | 19 confirmed (1 critical / 4 high / 7 medium / 7 low) + 1 needs_validation; ALL 4 run-1 needs_validation items re-derived by fresh verifiers and CONFIRMED (all low, one location-corrected); 5 fix-revalidation FAILURES found; ALL 19 fixed in the 1.8.8 commit; artifacts at `security-audit-runs/phoenix-analysis/run-2/` |
| run-10 | 2026-10-24 | 202c221 (1.9.132) | standard (fleet-ledger rebuild; runs 1-8 artifacts lost to resets) | 38-unit ledger (25 covered / 10 candidate / 3 deferred at early stop), 31 agents (10 hunters + 3 critics + 9+9 verifiers), 6 confirmed (1 medium: scraper-content egress parity; 5 low) + 3 needs_validation; artifacts at security-audit-runs/phoenix-analysis/run-10/ (outside repo) + worklog Task 336 / memory §331 |
| run-11 | 2026-10-24 | 6b35020 (1.9.133) | standard-scoped (the 3 run-10 deferred units) | 6-unit ledger (5 confirmed-bearing covered / 1 out_of_scope), 23 agents (5 hunters + 1 critic + 8+8 verifiers + 1 replacement re-checker), 8 confirmed (ALL medium: vidsrc transport rungs + unpinned remote wasm, cinecat engine fetch path, EmbedResolver redirects + uncapped body, got_scraping_helper/toonworld4all, moviesdrive_v2 refusal fall-through + family-origin adoption) + 0 needs_validation; cinecat/stellar PINS verified healthy; artifacts at security-audit-runs/phoenix-analysis/run-11/ (outside repo) + user copy download/run-11-findings/ + worklog Task 337 (run-11) / memory §333 |
| run-12 | 2026-10-25 | 9286f1b (1.9.135) | standard-scoped (the run-11 recorded out-of-scope gap: anisnatch.cjs + hub_extractor.cjs helper-consumer parity) | 6-unit ledger (5 candidate / 1 out_of_scope: moviesdrive_v2 sibling recorded for a future run), 22 agents (3 hunters incl. 1 critic-added wave-2 + 3 critics incl. distinct final-clean + 8+8 verifiers), 8 CONFIRMED (6 medium: anisnatch zero-egress adoption/transport + unbounded sync inflate; hub_extractor per-hop parity + AJAX unknown-family adoption + unbounded recursion + uncapped bodies; 2 low: unanchored googleusercontent substring pins at :856/:961, zero live paths today) + 0 needs_validation; wave-2 branches (page-scrape/link-protector) verified HOLDING; fix queue in REPORT.md priority order; artifacts at security-audit-runs/phoenix-analysis/run-12/ (outside repo) + user copy download/run-12-findings/ + worklog Task 339 (run-12) / memory §336 |
| run-13 | 2026-10-25 | 0e70f2b (1.9.137) | standard-scoped (the run-12 recorded out-of-scope sibling: moviesdrive_v2.cjs + MoviesDriveV2.js + buildStreamResults boundary) | 6-unit ledger (5 candidate / 1 out_of_scope), 25 agents (6 wave-1 slices + 1 wave-2 critic-ordered slice + 2 critics incl. distinct final-clean + 8+8 verifiers; disclosed deviation: gateway killed full-hunter sessions → packs split into fast independent slices), 8 CONFIRMED (7 medium: fetchText fallback rung unguarded dials; fetchRedirectChain hop-exhaustion unchecked adoption; headOk/rangeOk/probeGpdl unguarded; probeGpdl res.url ship; permalink/var-url/mirror adoptions without policy; uncapped non-Fetcher bodies; __hubcloudBase unanchored no-TTL adoption — 1 low: wrapper ship boundary no-marker/no-recheck, server-side faces all guarded) + 0 needs_validation; Task-338 pins re-verified holding (fixture 9/9); out-of-scope leads: Fetcher.js CF-fallback cap, streamGate probeVeevCdn, nuvioHelpers s.headers; artifacts at security-audit-runs/phoenix-analysis/run-13/ (outside repo) + user copy download/run-13-findings/ + worklog Task 342 / memory §339 |
| run-15 | 2026-11-13 | bd12e55d (1.9.348) | standard-scoped re-derivation (the prior audit session's artifacts were lost to the 2026-11-13 sandbox recycle before any record; every verdict re-measured at the same head) | 4-unit ledger (all covered, validators PASS), 2 CONFIRMED low (curl URL-globbing class at BOTH sinks: cf-fetch curlArgsFor -sL + HubExtractor _curlRedirectTarget — measured one-argv-two-dials PoC; fixed Task 550 as -sgL / '-g' + 2 pins) + 1 hardening gap fixed (navigable same-origin svg without document CSP — /chip+/public setHeaders stamp deny-all svg CSP, Task 551 +1 pin) + F4 verifier maintenance (task455 A44 79→82, task463 A11 deps-array literal, floor466→task459_nekowatch_relay_unit rename; Task 552, zero product bytes); parser class measured CLEAN (egress IP parser vector-proof incl decimal/hex/octal/mixed/IPv4-mapped; fetchWithCurlStatus tail spoof-proof by construction); artifacts security-audit-runs/phoenix-analysis/run-15/ (outside repo) + permanent closeout security-audit/audit-cf-run15/ (in repo) + user copy download/audit-cf-run15-REPORT.md |

## Run-1 confirmed findings (all fixed in this commit)

- CRITICAL `/reanime-proxy` curl file://+gopher:// full read → shared egress guard + `--proto` lock
- CRITICAL scraper execSync shell injection (Pantyflix ×3, AnimeKai ×1) → `execFileSync('curl', [...])` array form
- CRITICAL vm host-realm leaks (multishows, katdrama) → in-sandbox bootstrap shims
- HIGH configsave overwrite-without-current-password → verify gate for existing UUIDs
- HIGH `/debug/configsync?full=1` global sid leak → caller-provable scoping
- HIGH unauth sweep amplification → dual-tier express-rate-limit (env-tunable) + refresh Origin/token gate
- MEDIUM /proxy+/range-proxy SSRF, rawfetch oracle, m3u8 steering, proxy buffering OOM, subfix gzip bomb, upload retention, version_sids provenance → all patched (see the 1.8.7 commit message for the full map)

## Run-2 confirmed findings (all fixed in the 1.8.8 commit, 336bfb6)

- CRITICAL reval `scraper-vm-host-realm-leak`: 1.8.7 shims missed the SANDBOX OBJECT's host-realm prototype chain → null-prototype sandboxes (multishows+katdrama), primitive-only readback, generateWT re-entered via runInContext timeout
- HIGH `/subfix` had no egress guard; HIGH `/range-proxy &fallback=` unguarded; HIGH reval post-redirect checks missing on got/Fetcher/xor/curl branches → shared assertEgressFinalHop (name+DNS) everywhere, Fetcher hop counter, curl %{url_effective} sentinel
- HIGH stellar engine remote-JS host eval → vendored engine.js/.wasm with sha384 pins (fail-closed); remote fetch = passive update-check only
- MEDIUM revals: proxy buffering (bounded-read.cjs counting destroyer), rawfetch maxbytes=-1 clamp, subfix transport decompress + 128MB cache byte budget, version_sids durable provenance (durable consult + owner-conditional upsert); MEDIUM new: account-sid seed poison (seedFromBootstrap refuses u<32hex>), stream_cache retention (boot+24h), egress-guard name canonicalization (canonicalizeHost + widened names/ranges, shared by /api/proxy-config)
- LOW: ADDON_PASSWORD timingSafeEqual helper (7 gates), /debug/source stack field dropped, configsync account-segment exemption, status.html CSP meta + /status frame-ancestors header, lockfile backfilled 237/237 resolved+integrity (zero version drift)

## Known residuals (tracked, deliberate)

- ✅ XFF RESOLVED 2026-10-12 (Task 254): the owner one-request measurement (temporary gated /debug/xffowner, removed after one deploy cycle) proved the edge APPENDS — spoof survives leftmost — so the item promoted to CONFIRMED MEDIUM and was FIXED: xffClientKey now keys on the rightmost IP-shaped non-private entry (egress-guard policy; rotation-proof, 11/0 checks). Global 1200/min tier unchanged; deployed STREAM_RATE_LIMIT_* env values remain dashboard-visible (defaults 240/1200).
- The vm module itself is not a security boundary by Node's own docs — the null-prototype sandboxes close every REACHABLE escape found so far (global constructor chain + shim objects), but treat upstream bundles as semi-trusted input regardless; the vm-readback finding is fixed by timeout-bounded re-entry, and worker-thread isolation remains the deeper hardening option (deferred).
- Stellar rotation self-heal is now MANUAL by design: upstream engine rotations trigger a loud "[stellar-engine] NOTICE" log; update src/vendor/stellar + the two PINNED_ASSETS sha384 values in a reviewed commit.
- boundedGotBuffer bounds DECOMPRESSED bytes at 8-12MB but a plain (non-compressed) oversized body can still transiently allocate within the 30s request window before the cap destroys the transfer — the demonstrated bomb class (Content-Encoding: gzip) is closed; a counting-stream for the raw phase is the deeper option (deferred).
- /proxy, /range-proxy, /subfix, /reanime-proxy, /extract remain rate-limit-free by run-1 design (egress-guarded); extending a tier there is an owner decision.
