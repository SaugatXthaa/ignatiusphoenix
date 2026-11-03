# Tasks: Task 442 verified cleanup + health check

## 1. Recovery watcher (P1)
- [x] 1.1 Build `scripts/task442_blocked_recovery_watch.mjs` (multi-title ladder, bounded JSON, `--watch N`, recovery stamps)
- [x] 1.2 Baseline cycle run — 4 verdicts recorded (all still blocked, honest)
- [x] 1.3 Register 2h cron automation (job 498023) with loud-recovery reporting contract

## 2. Spec-Kit integration (P1)
- [x] 2.1 Install specify-cli (uv), clone + verify kit
- [x] 2.2 `specify init --here` with generic integration → `.specify/`
- [x] 2.3 Fill `.specify/memory/constitution.md` with project principles (I–VII)
- [x] 2.4 Mandate in rules.md §J.128 + memory.md §108 (automatic use, every time)

## 3. Verified cleanup (P2)
- [x] 3.1 Inventory tracked + untracked repo files; classify vs Task-420 retention set (418 tracked; only 12 candidates survived the doctrine)
- [x] 3.2 Reference-check every candidate — 6 task<400 suites are CONTRACTUALLY retained (agent.md roster + rules.md §102); task394_egress_census is a battery-suite fixture; keys/toggle v1 probes are Task-436-era evidence (≥400 doctrine)
- [x] 3.3 Removed: bun.lock (zero live refs — all "bun" hits were ubuntu/bundled false positives); local gitignored ephemera task57_sweep.log, task99b_server.log, task61/, task64/ (4.6MB). FOUND + FIXED: .secrets/ was NOT gitignored (credential-leak hazard) — added to .gitignore
- [x] 3.4 Regression floor green post-removal (battery 25/25 + units + UI audit)

## 4. End-to-end health check (P2)
- [x] 4.1 Battery 25/25 (chunks 1-13, 14-25); task434 53/0; task439 41/0; task427 live probe 27/1 (1 = documented sandbox-egress GT 429 artifact)
- [x] 4.2 UI audit PASS desktop+mobile (fresh-boot /configure 10.7ms local, 0.21s prod — instant-open verified)
- [x] 4.3 Prod: manifest v1.9.234; user-path /stream tt15354916 R1 33.3s/16 + R2 46.4s/6 (stacked-tail documented headroom class) + R3 quiet 44.1s/47 — all 200, zero 429, convergence intact
- [x] 4.4 Commit + push + deploy verify

## 5. Converge (P3)
- [x] 5.1 Worklog append + records
