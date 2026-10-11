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

## Run-1 confirmed findings (all fixed in this commit)

- CRITICAL `/reanime-proxy` curl file://+gopher:// full read → shared egress guard + `--proto` lock
- CRITICAL scraper execSync shell injection (Pantyflix ×3, AnimeKai ×1) → `execFileSync('curl', [...])` array form
- CRITICAL vm host-realm leaks (multishows, katdrama) → in-sandbox bootstrap shims
- HIGH configsave overwrite-without-current-password → verify gate for existing UUIDs
- HIGH `/debug/configsync?full=1` global sid leak → caller-provable scoping
- HIGH unauth sweep amplification → dual-tier express-rate-limit (env-tunable) + refresh Origin/token gate
- MEDIUM /proxy+/range-proxy SSRF, rawfetch oracle, m3u8 steering, proxy buffering OOM, subfix gzip bomb, upload retention, version_sids provenance → all patched (see the 1.8.7 commit message for the full map)

## Known residuals (tracked, deliberate)

- Same-fetch redirect re-guard: entry + final-URL checks cover the starts and ends of redirect chains; per-hop re-guard exists only on /api/proxy-config (manual redirect loop). The undici-followed middle hops are a documented residual (needs_validation class).
- The multishows challenge shim now runs sandbox-realm, but the vm module itself is not a security boundary by Node's own docs — treat upstream bundles as semi-trusted input regardless.
- XFF spoofability and Render edge rate caps are deployment facts (needs_validation); the global limiter tier exists precisely because the per-client tier's key can be spoofed.
