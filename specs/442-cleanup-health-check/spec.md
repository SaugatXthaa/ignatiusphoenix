# Feature Specification: Verified cleanup + end-to-end health check (Task 442)

**Created**: 2026-11-03

**Status**: In progress (watcher + spec-kit shipped; cleanup/health executing)

**Input**: User description: "Watch the 4 upstream-blocked ones for recovery windows (like the movielinkbd watcher), and also move to the remaining inherited items (toggle polish already shipped in Task 436/437). Remove unwanted codes completely, do a proper clean up and make a clean code and files no mess up or anything, do a proper check and verify first, also check for any references do verify then only remove, don't break any codes and files and don't break anything. Also don't guess only, verify it first. Make no mistakes, Do a health a complete check up from top to bottom end to end without skipping and ignoring anything. Implement and integrate this kit [github/spec-kit] and use it every time automatically, also add in rules.md and memory.md to use it automatically everytime."

## User Scenarios & Testing

### User Story 1 — Recovery watcher for the 4 upstream-blocked sources (Priority: P1)

bollyflix, anisnatch, videasy, persianstremio (Task 441 upstream verdicts) are watched for recovery windows automatically, the movielinkbd-watcher pattern (multi-title ladder, bounded state JSON, firstRecoveryAt stamps).

**Why this priority**: recovery windows are the only path these sources deliver again; catching them turns honest zeros back into delivery without touching working code.

**Independent Test**: run `node scripts/task442_blocked_recovery_watch.mjs` — one cycle prints per-source verdicts and appends to `scripts/task442_blocked_watch.json`.

**Acceptance Scenarios**:
1. **Given** all 4 sources still upstream-blocked, **When** a cycle runs, **Then** each source records `still blocked` with per-rung evidence and cycle count increments.
2. **Given** a source recovers upstream, **When** its validated title delivers ≥1 stream, **Then** `firstRecoveryAt`/`lastRecoveredAt` stamp and the cycle log prints RECOVERY WINDOW OPEN.
3. **Given** the automation, **When** time passes, **Then** a scheduled turn runs the watcher every 2h without human action (cron job registered).

### User Story 2 — Spec-Kit integrated and automatic (Priority: P1)

GitHub Spec Kit is scaffolded into the repo and mandated as the standing workflow in rules.md + memory.md.

**Independent Test**: `.specify/` exists with constitution/templates/scripts/commands; rules.md §J.128 and memory.md §108 record the mandate; `specify --version` works.

**Acceptance Scenarios**:
1. **Given** the repo, **When** a non-trivial task starts, **Then** the speckit flow (constitution → specify → plan → tasks → implement → converge) runs without asking the user.
2. **Given** a small measured fix, **When** the full tree is overhead, **Then** the worklog entry carries an inline spec+plan and the constitution check is still applied.

### User Story 3 — Verified cleanup, zero breakage (Priority: P2)

Unwanted code/files are removed ONLY after a reference check proves zero live references; the Task-420 retention set (rules.md §D.24) is preserved; the full regression floor stays green.

**Independent Test**: inventory → per-candidate reference grep (src/, scripts/, package.json, render.yaml, .env.defaults, battery runners) → removal list → regression floor green after removal.

**Acceptance Scenarios**:
1. **Given** a candidate file, **When** any live reference exists, **Then** it is NOT removed.
2. **Given** removals applied, **When** the regression floor runs, **Then** battery 25/25 + all unit suites pass unchanged.

### User Story 4 — Complete end-to-end health check (Priority: P2)

Top-to-bottom: manifest/config, regression floor, UI audit, live prod probes (user-path /stream convergence + per-source sanity), no skipped suites.

**Independent Test**: run the standing floor runners + prod verification steps; every suite reports a count.

## Requirements

- **FR-001**: The watcher MUST probe prod `/debug/source` solo (cache-bypassing) with the Task-441-validated niche titles per source.
- **FR-002**: The watcher MUST keep bounded history (≤200 cycles) with `firstRecoveryAt`/`lastRecoveredAt` stamps.
- **FR-003**: A scheduled automation MUST run the watcher every 2 hours and report recoveries loudly; code changes only after a confirmed window.
- **FR-004**: Spec-Kit MUST be scaffolded (`.specify/`) with a project constitution derived from rules.md, and both rules.md and memory.md MUST mandate automatic use.
- **FR-005**: Cleanup removals MUST pass a reference check (grep across live code + runners + package/render/env) and preserve the Task-420 retention set; task≥400 scripts stay.
- **FR-006**: The health check MUST run the full standing floor (battery, prune/consent/timeout/unit suites, UI audit) and production verification (manifest version, /configure speed, user-path /stream rounds, per-source sanity) without skipping.

## Success Criteria

- **SC-001**: Watcher baseline cycle recorded (4 verdicts) + cron registered.
- **SC-002**: `.specify/` present; constitution filled with project principles; rules.md §J + memory.md §108 added.
- **SC-003**: Every removed file has a recorded zero-reference check; every retained file in the retention set intact; regression floor green post-removal.
- **SC-004**: Health check reports every suite count and every prod check; nothing reported "skipped".

## Assumptions

- "The 4 upstream-blocked ones" = bollyflix, anisnatch, videasy, persianstremio (the Task-441 upstream verdicts; rogmovies/castle verified healthy-with-narrow-catalog, animecube a catalog pivot).
- Cleanup scope = tracked repo inventory judged against the Task-420 retention doctrine; gitignored local artifacts (skills/, research/, download/, agent-ctx/) are workspace-side, not repo mess.
- Deploy only happens if the cleanup actually changes tracked product/docs files.
