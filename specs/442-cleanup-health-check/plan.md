# Implementation Plan: Task 442 verified cleanup + health check

**Branch note**: single-branch rule (rules.md §127) — all work on `main`; the spec-kit default of feature branches is consciously NOT used (constitution outranks kit default).

## Measured context (facts, not guesses)

- The 4 upstream-blocked sources and their exact wall classes are recorded in Task 441 (worklog + memory §107).
- Probe mechanics proven by `scripts/task441_flaky_probe.mjs` (prod /debug/source solo, cache-bypassing, 95s cap).
- Watcher doctrine precedents: task260/265 movielinkbd watch, task267 animecube/animo watch, task276 t4a watch (bounded JSON + firstRecoveryAt + `--watch N` mode).
- Retention doctrine for cleanup: rules.md §D.24 (Task 420 amendment) — battery suites + transitive fixtures/helpers + runners (task397_battery.sh, task380_*) + build tooling (build_formatter_bundle.sh) + rules-referenced standing tools (task51_verify_all.cjs, task215_source_meta_inventory.cjs) + ALL task≥400 scripts stay.
- Standing regression floor (Task 441 record): battery 25/25, task390 37/0, task439_timeout 41/0, task434_prune 53/0, task393_consent 93/0, task269 221/0, task408 46/0, task100 108/0 + UI audit PASS.

## Tech stack / approach

- Watcher: dependency-free Node 20 `.mjs` (fetch + fs), state JSON under `scripts/`, cron agent-turn every 2h (fixed_rate 7200s).
- Spec-kit: specify-cli via `uv tool install`, `specify init --here --integration generic --commands-dir .specify/commands/`, constitution hand-filled from rules.md.
- Cleanup: inventory script enumerates tracked files; reference check via ripgrep across live surfaces; removals only from the verified-zero-reference set; `git rm` tracked + `rm` untracked strays.
- Health check: run the standing floor locally on a scratch port, then prod verification against Render.

## Verification strategy

- Every suite prints its count (no skipped/ignored).
- Post-removal: `node --check` on touched files + full floor re-run.
- Prod (post-deploy): manifest version bump visible, /configure fast, user-path /stream rounds converge, per-source sanity probes.

## Risks

- Removing a script another suite imports transitively → mitigated by grep of `require(`/`import` of the filename + floor re-run.
- Cron watch hammering prod → 4 sources × ≤2 rungs × 1 probe / 2h ≈ negligible; probes are solo and bounded.
