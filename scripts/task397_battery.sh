#!/usr/bin/env bash
# Task 397/400 runner, Task-420 roster re-alignment (owner-approved);
# Task-426 roster extension: +task426_translation_unit. Task 594: +task594_e2e (the
# FR-editor integration floor). Task 614: +task614_vivarium_unit (the vivarium.st
# integration vectors). Task 616: +task616_unit (gotaku k-discovery + kadar +
# registration + keeper persistence + badge-editor fix pins). Task 617:
# +task617_unit (content-year fill + peckle wrong-content guards + the AniPm
# match contract + the hdhub4u TV/master-validation pins). Task 619:
# +task619_cinesrc_unit (the cinesrc.st seal-port vectors — x-cs-q envelope,
# inline blob-worker PoW round-trip, roster/chunk-scan parse laws, master
# law, wiring). Task 621: +task621_login_cache_unit (the verified-login cache
# + the sql-pool recycle watchdog). Task 644: +task644_verdict_worker_unit
# (the subtitle verdict-gate off-loop floor — worker==in-process verdicts,
# stocked law over the wire, honest-miss laws, the between-candidates yield).
# Task 647: +task647_owner_fixes_unit (the owner fix trio floor — slice-before-post
# byte-identity + wire bounds, the worker slices+legacy shapes, the SWR union/
# freshness/trim laws, the proxy downloader-headroom source laws).
# Task 648: +task648_owner_trio_unit +task648_new_sources_unit (the fli.cx +
# bingebang adapter floors — ladder/quality/server laws, the bingebang
# byte-faithful SHA-256-CTR + XOR crypto round-trips, the challenge detect,
# the registration laws incl. the nuvio-extractor trap, the card-face subtitle
# merge law) + task648_third_wave_unit (the third-wave cold-episode zero-ship
# floor — cut cascade law + the envMs 0-honest kill-switch law + the live
# slow-fan harness ship/kill-switch pair).
# Task 652b: +task652_subs_token_restamp_unit (the stale-capability-token restamp floor — mint/decrypt round-trip, keep vs restamp laws, xlat/dual depth, per-boot determinism, anon skip, the honest dead-token error, the serve-boundary wiring pins). Task 655: +task655_eager_hydrate_unit (the boot-time eager-hydrate floor — real-SQL file: DB, cross-scope hydration, mem-first proof, the ts-non-regression law, kill-switch + fail-open, the suffix-mirror source laws). Array now carries 37 suites.
# Authoritative battery: 29 suites. Usage:
#   bash scripts/task397_battery.sh              # full run, one server boot
#   bash scripts/task397_battery.sh <first> <last>  # 1-based chunk (sandbox-safe)
# task266_e2e_config expects a pre-booted server on :7333 (its documented
# convention) — automated here. task124_e2e_sync spawns its own server.
set -u
cd "$(dirname "$0")/.." || exit 1

FIRST="${1:-1}"
LAST="${2:-37}"  # 35 SUITES entries after Task 648 (+task648_owner_trio_unit +task648_new_sources_unit +task648_third_wave_unit) — a stale LAST past the array end hits SUITES[idx-1] unbound (seen live this session)
LOG=/tmp/task397_battery_c${FIRST}-${LAST}.log
: > "$LOG"

echo "== pkill old instances =="
pkill -f "node src/index.js" 2>/dev/null; sleep 1

echo "== boot :7163 =="
PORT=7163 nohup node src/index.js >>"$LOG" 2>&1 &
SRV=$!
UP=0
for i in $(seq 1 40); do
  if curl -s --max-time 2 http://127.0.0.1:7163/health | grep -q '"status":"ok"'; then UP=1; break; fi
  sleep 1
done
if [ "$UP" != "1" ]; then echo "SERVER FAILED TO BOOT"; tail -30 "$LOG"; kill $SRV 2>/dev/null; exit 1; fi
echo "server up (pid $SRV): $(curl -s http://127.0.0.1:7163/health | head -c 120)"

SUITES=(
  task426_translation_unit.mjs
  task419_tenies_unit.mjs
  task416_size_unit.mjs
  task416_status_truth_unit.mjs
  task394_cf_hardening_unit.mjs
  task394_egress_closure_unit.mjs
  task393_consent_unit.mjs
  task398_account_protection_unit.mjs
  task408_4k_sources_unit.mjs
  task100_unit.mjs
  task124_unit.mjs
  task141_unit.mjs
  task143_unit.mjs
  task382_sanitize_unit.mjs
  task388_reorder_and_hunt.mjs
  task390_unit.mjs
  task396_hunt_unit.mjs
  task400_activity_panel_unit.mjs
  task269_wiring_audit.mjs
  task266_unit_subtitles.mjs
  task110_boot_verify.mjs
  task124_e2e_sync.mjs
  task266_e2e_config.mjs
  task594_e2e.mjs
  task614_vivarium_unit.mjs
  task616_unit.mjs
  task617_unit.mjs
  task619_cinesrc_unit.mjs
  task621_login_cache_unit.mjs
  task644_verdict_worker_unit.mjs
  task647_owner_fixes_unit.mjs
  task648_owner_trio_unit.mjs
  task648_new_sources_unit.mjs
  task648_third_wave_unit.mjs
  task652_subs_token_restamp_unit.mjs
  task655_eager_hydrate_unit.mjs
  task657_tail_completion_unit.mjs
)

PASS=0; FAIL=0; FAILED=""
for idx in $(seq "$FIRST" "$LAST"); do
  s="${SUITES[$((idx-1))]}"
  [ -z "$s" ] && continue
  echo ""
  echo "=== [$idx] $s ==="
  # task266_e2e_config convention: the operator boots :7333 first.
  SRV266=""
  if [ "$s" = "task266_e2e_config.mjs" ]; then
    PORT=7333 nohup node src/index.js >>"$LOG" 2>&1 &
    SRV266=$!
    for i in $(seq 1 40); do
      curl -s --max-time 2 http://127.0.0.1:7333/health | grep -q '"status":"ok"' && break
      sleep 1
    done
  fi
  OUT=$(timeout 300 node "scripts/$s" 2>&1)
  RC=$?
  if [ -n "$SRV266" ]; then
    kill $SRV266 2>/dev/null
    pkill -f "node src/index.js" 2>/dev/null
    sleep 1
  fi
  TAILLINE=$(echo "$OUT" | tail -4 | tr '\n' ' | ')
  echo "rc=$RC  tail: $TAILLINE"
  { echo "--- $s (rc=$RC)"; echo "$OUT" | tail -6; echo; } >> "$LOG"
  if [ "$RC" -eq 0 ]; then PASS=$((PASS+1)); else FAIL=$((FAIL+1)); FAILED="$FAILED $s"; fi
done

echo ""
echo "==================================="
echo "BATTERY[c${FIRST}-${LAST}]: $PASS passed, $FAIL failed"
if [ "$FAIL" -gt 0 ]; then echo "FAILED:$FAILED"; fi
echo "full tails in $LOG"

kill $SRV 2>/dev/null
pkill -f "node src/index.js" 2>/dev/null
exit 0
