# PhoeniX (ignatiusphoenix) Constitution

## Core Principles

### I. Evidence Before Code (NON-NEGOTIABLE)
No fix without a measured root cause. Real evidence only: prod `/debug/source` sequential solo probes, `/debug/stream` timings with the user's exact config shape, ffmpeg/byte probes, sandbox A/B runs of the actual modules, or `/debug/rawfetch` egress comparisons. "Without guessing" is a hard user requirement (rules.md §B.7). Every verdict names its measurement; a verdict without a reproducible script under `scripts/` is not a verdict.

### II. Honest Failures, Never Fake Delivery
An upstream dead end must produce a fast, documented, honest zero — never a fake/hardcoded card, never a silent swallow, never a stuck-loading class on our side (§A.6). Diagnostic layers must be as honest as the product path: `/debug/*` resolves config exactly like the app path and never lies about what users get. Upstream-blocked classes are documented (rules.md §C), stay registered so they self-heal, and get watched for recovery windows (Task 442 watcher pattern) instead of being deleted on a bad day.

### III. Minimal Diffs, No Unnecessary Breakage
Touch only the lines the measured root cause demands. If a fix needs a rewrite of a working source, stop and re-verify the diagnosis (§B.8/§B.9). Stale comments are bugs — update the comment AT the site when behavior changes (§B.11). Cleanup removals happen ONLY after a reference check proves zero live references, and the full regression floor must stay green across every removal.

### IV. Config Is Law
The user's configured values — timeouts (currently 45s), priority sources, subtitles, filters, qualities, sources options — must be obeyed by every code path (stream, subtitles, debug, dashboard), verified on production, not assumed. Every surface that can carry config must deliver it (Tasks 236–245, 317/318 doctrine). A change that makes any configured value advisory is a regression.

### V. Never Regress the Product Guarantees
No torrent. Every card directly playable (direct/HLS or `/proxy`/`/range-proxy`, zero html-url cards). 4K-first ordering. Subtitles on every card (Atlantic pipeline). Anime parity. Pinned scheduling/reserve constants change only with production-measured reasons (§B.14; task390/task439 unit pins). Host circuit-breaker exemptions (pixeldrain) stay exactly as ruled.

### VI. Regression Floor Before and After
The standing floor (battery + unit suites + UI audit, runners under `scripts/`) is green before any push and re-green after. Local E2E on a scratch port → baseline guard → commit → push → Render deploy verified → production checks on ≥2 titles → only then report (§D.22). Client truth (Stremio/Nuvio on the user's device) is the acceptance bar.

### VII. Simplicity and Clean Inventory
Dead code, superseded probes, stray files and duplicate docs are removed — but only via the reference-verified path (grep across src/, scripts/, package.json, render.yaml, .env.defaults; keep the Task-420 retention set: battery suites + fixtures + runners + build tooling + rules-referenced standing tools + all task≥400 scripts). The repo stays single-branch `main` (§127 ritual); credentials never touch git.

## Additional Constraints

- Node 20, Render free tier (0.1 CPU): concurrency/cap ladders and the 45s envelope are measured physics, not preferences; every tightening is production-measured before shipping.
- Cache semantics: empty results cache 15s max, non-empty `min(ttl, 15min)`, never cache errors (§B.17).
- Credentials live in `.secrets/` (gh-token chmod 600, gitignored); never printed, never committed; render.yaml secrets stay sync:false.
- Upstream reality classes (datacenter gates, tarpits, re-uploads) are documented classes — code stays correct and fail-fast; recovery is watched, not assumed.

## Development Workflow (Spec-Kit)

Every non-trivial task (new feature, cross-cutting change, source addition with design decisions, refactor) runs the spec-kit flow, in order:

1. `/speckit.constitution` — check/amend this file first (amendments recorded in worklog with the task number).
2. `/speckit.specify` — write the baseline spec from the user request (`.specify/templates/spec-template.md`).
3. `/speckit.clarify` — when requirements carry ambiguity, resolve before planning.
4. `/speckit.plan` — implementation plan with measured context (current behavior, evidence).
5. `/speckit.checklist` — quality gate for requirement completeness when the change is broad.
6. `/speckit.tasks` — decompose into verifiable tasks.
7. `/speckit.analyze` — cross-artifact consistency check before implementing.
8. `/speckit.implement` — execute tasks with the regression floor as the gate.
9. `/speckit.converge` — assess the result against the spec; append remaining work as tasks.

Small, measured fixes (single root cause, minimal diff) may compress the flow to an inline spec+plan note in the worklog entry — but the constitution check (Principles I–VII) is NEVER skipped, and the artifacts live under `.specify/` when the task is non-trivial. Command definitions: `.specify/commands/speckit.*.md`; helper scripts: `.specify/scripts/bash/`.

## Governance

This constitution is the spec-kit governance layer and supersedes ad-hoc practice; `rules.md` remains the operational rulebook (its numbered rules are the constitution's enforcement detail). Amendments require a worklog record with task number and the measured reason. All reviews verify compliance with Principles I–VII; complexity must be justified by evidence.

**Version**: 1.0.0 | **Ratified**: 2026-11-03 | **Last Amended**: 2026-11-03
