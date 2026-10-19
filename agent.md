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
- **Regression batteries before every push.** The pinned suites
  (task285r26/r28/r29_unit, task293_ui_probe, task124_unit, task141_unit,
  task143_unit, task110_config_sync, task293_atlantic_subs_battery, plus the
  new task296_monitor_persist_unit) run against the changed bytes BEFORE the
  commit. A pinned failure is either a real regression (fix the code) or a
  documented re-pin (bump the pin AND say why in the commit message).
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

- GitHub remote carries the user-supplied token; keep it, never reset it,
  verify with `git ls-remote` before the first push of a session.
- `memory.md` (numbered sections) + `rules.md` (numbered rules) + `worklog.md`
  (Task-ID sections) update EVERY cycle; a fix without a rules.md entry will
  be re-broken by a future session.
- Repo = origin/main only; sync first, work on top of origin/main.
- Respond in the user's language (English).
