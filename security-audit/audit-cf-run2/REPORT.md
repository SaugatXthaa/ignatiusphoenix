# audit-cf-run2 — CLOSEOUT REPORT (permanent, tracked)

> **What this file is**: the permanent in-repo closeout of the Cloudflare-focused
> security audit run-2 ("audit-cf-run2"). The run's original ephemeral artifacts
> (`audit-cf-run2/{REPORT.md, findings.json}` + coverage ledger) were destroyed by
> the 2026-11-03 sandbox recycle; this file is **reconstructed from the
> authoritative append-only records** (worklog Task 435/436, memory §103/§107,
> rules.md §G/§I) and **re-verified live at v1.9.234 on 2026-11-03**. Nothing
> here is guessed: every verdict cites its record and/or a fresh measurement.
> Committed to the repo so no recycle can ever destroy the audit record again.

## Run identity

- **Run**: audit-cf-run2 (successor of audit-cf-run1), executed ~Task 435 on v1.9.225 (prod commit cd20d9f, 76 sources).
- **Method**: 4 recon waves mapped every Express face to line level; hunters h1–h7; decisive parent-side verification of every prior lead at current lines; validators (security-audit/validate-*.cjs, 65 tests green today) governed the findings shape.

## Run-2 verdict (recorded Task 435)

**Zero open security vulnerabilities. 1 confirmed functional bug (fixed + pinned). Owner notes resolved or withdrawn.**

### All 9 prior leads — verified resolved at run time

| Lead | Resolution | Evidence |
| --- | --- | --- |
| hianime-guard-defeat | Task 390 named fix | worklog Task 435 |
| anisnatch-mirror-relay | Task 390 named fix | worklog Task 435 |
| hubextractor-curl-peek | Task 390 named fix | worklog Task 435 |
| febbox-cookie-transport | `febboxCookieAllowedHost` suffix allowlist (febboxToken.cjs:74-78) | worklog Task 435 |
| got-bare / nuvio-bare / residue egress sweep | Task 394 "one census to rule them all" | task394_egress_closure_unit 31/0 |
| turso-history-tokens (2 leads) | BOTH tokens measured DEAD (Task 394b); HEAD clean post Task-420e | worklog Task 435 |
| vendor-react-pin (run-1 open item) | vendorPins.cjs sha384 gate — 500 on mismatch | worklog Task 435 |
| proxy-rewrite-raw-host | mint faces ride hostUrlFromReq | worklog Task 435 |

Also re-verified inside run-2: Oct-30's five confirmed fixes present + battery-pinned; Prune (Task 434) contract (env-only authority, account-level freshest-anchor semantics, Danger-Zone ritual reuse, PRUNE_BATCH_CAP 500, VACUUM latch).

### Functional bug found & fixed (run-2)

`/public/uploads/:name` write-through seeder referenced handler-scoped `intEnv` (defined only inside POST /api/upload) → ReferenceError at seeded-GET, silently swallowed → the durable re-seed path never ran. Fixed to module-scope `envNum` + 2 regression pins in task394_cf_hardening_unit (26/0).

### Owner notes — final state

1. **"4 subtitle provider API keys committed in history" → WITHDRAWN (Task 436, measured false lead).** A value-shape sweep of the entire pre-Task-420e tree (4 key-shape regexes + dummy filter) proved the only key-shaped literals are scripted DUMMIES (`sk_invalid_000` under an explicit `.badkey` label, `INVALID_PROBE` contrasts) and FIELD NAMES — no real key was ever committed. Doctrine recorded at memory §107/§108 era: a "keys in history" finding is guilty until proven by a VALUE sweep.
2. **Turso history hygiene** — both historical tokens measured DEAD (Task 394b). Residual history-only tokens (task114-era TMDB key, task16 nhd, task125 cinefreak) are site-scoped, NOT used at HEAD, optional hygiene only.

## Fresh verification stamps — 2026-11-03, v1.9.234 (this closeout)

| Check | Result |
| --- | --- |
| task405_audit_reverify (run-1 F1–F5 SSRF/reanime/buffer/inflate/rate-limit fixes at current tip) | **31/0 PASS** |
| task394_cf_hardening_unit + task394_egress_closure_unit (battery) | **26/0 + 31/0** |
| Full regression battery | **25/25** |
| UI audit desktop+mobile | **PASS** |
| Keys live (owner-default census, no key material read): subsource/subdl/wyzie/jimaku ran; subdl 16+5, wyzie 10, jimaku 7 delivered; `keys=4, cfgSrc=owner-default` | **4/4 ACTIVE, verified in-pipeline** |
| AI translation: keyless GT through prod egress (`valid=true, "Hallo Welt.", 1482ms`) | **LIVE VALID** |
| AI translation: 10 keyed provider ids honest no-key verdicts | **10/10 honest, 0 crashes, 0 fake-valids** |
| task427_live_probe | 27/1 (the 1 = documented sandbox-egress GT 429 artifact; prod GT proven VALID same day) |

## Standing state after closeout

- **Open security findings: 0.**
- Keyed AI providers (gemini/openai/anthropic/deepl/deepseek/xai/mistral/openrouter/cfworkers/custom) activate per-owner-key via the dashboard; the per-provider live verdict surface is the dashboard Test button (machinery proven today).
- The 5th keyed subtitle provider (subsro) has no owner key — its "No key provided" row is honest, not an error.
- Render env underlay `subtitleEnvKeys` all false = unarmed by design (pasted per-account keys always win).
