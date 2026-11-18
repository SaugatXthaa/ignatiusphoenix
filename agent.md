# agent.md — standing directives for every agent session

## 1. Never break what is already fixed (user order, 2026-10-19)

> "Don't break anything that you fixed until it needed another fix or you get
> bugs and errors."

This is a HARD constraint, ranked with the security rules. Concretely:

- **A fix is a contract.** Once a user-reported bug ships fixed (copy-URL,
  imports, slider smoothness, drag-box removal, press glow, tilt cap, surface
  re-translation, corner roundness, status rows, …), later work may not
  regress it — not for refactors, not for "simplification", not for parity
  ports. Before touching any surface that a past fix lives in, re-read the
  fix's code comment (every fix carries its img-number/user-quote provenance)
  and the rules.md entry that records it.
- **Regression batteries before every push.** The authoritative runner is
  `scripts/task397_battery.sh` — the Task-420 roster of 24 suites extended by
  Task 426 (owner order: integrate the StremioSubMaker features) to 25 and by
  Task 594 to 26 with task594_e2e (the FR badge-editor integration floor:
  studio def-save/storage law, full-screen editors, Regex rename, per-badge
  designs, My-stylish-pack import, reload-discard + zero-localStorage):
  task594 (e2e), task426 (translation unit), task419,
  task416 (size / vidy-note / status-truth), task394 (cf + egress), task393,
  task398, task404, task408, task100, task124 (unit + e2e), task141, task143,
  task382, task388, task390, task396, task400, task266 (unit + e2e),
  task110 boot-verify, and task269 wiring-audit (fully green since the Task
  425 re-pin — a pinned failure is a real regression unless re-pinned with
  evidence). It runs against the changed bytes
  BEFORE the commit. A pinned failure is either a real regression (fix the
  code) or a documented re-pin (bump the pin AND say why in the commit
  message). The legacy suites retained on disk (task285r26/r28/r29_unit,
  task293_ui_probe, task293_atlantic_subs_battery, task296_monitor_persist_unit,
  task110_config_sync, task286_audit_cadence) must still pass whenever their
  own surfaces change; they are no longer part of the every-push gate
  (Task-420 roster re-alignment, owner-approved).
- **A/B on pristine before blaming upstream.** When a check fails on the
  changed build, boot the pristine HEAD worktree and run the same probe. If
  pristine fails the same way, it is upstream drift — record it, don't
  "fix" it, and never let an upstream flap justify touching working code.
- **Self-verify the user's actual report in a real browser** before
  answering: reproduce their screenshot state locally, apply the fix, verify
  the exact visual/behavioral change (pixel-measure where reasonable), and
  re-verify the NEIGHBORING features of whatever was edited.
- **Scope discipline is part of this rule**: only change what the user
  reported or explicitly ordered. Same-to-same parity ports exclude the
  user-ordered removals (Snow, Cursor — rules.md 95) and never re-add or
  modify unrelated settings while "fixing" something else.

## 2. Standing operational rules (carried every session)

- The remote URL stays credential-free; auth rides `GIT_ASKPASS`
  (`.secrets/git-askpass.sh` → `.secrets/gh-token`, recreated after every
  sandbox recycle). Verify with `git ls-remote` before the first push of a
  session, and never commit or log the token.
- `memory.md` (numbered sections) + `rules.md` (numbered rules) + `worklog.md`
  (Task-ID sections) update EVERY cycle; a fix without a rules.md entry will
  be re-broken by a future session.
- Repo = origin/main only; sync first, work on top of origin/main.
- Respond in the user's language (English).
