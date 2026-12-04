#!/usr/bin/env node
// Task 439 — the configured-timeout obedience pins.
//
// User report (2026-11-02): "I have configured 45 seconds of timeout. Make
// always follow the configured timeouts and every settings and options."
// MEASURED on prod v1.9.229 before the fix:
//   • tt22084616 (Spider-Man) cold round, default 40s budget → HTTP wall 76.8s
//   • tt0338013 with ?max_timeout=45 → HTTP wall 50.6s
//   • /debug/stream telemetry: resolve internal 38.5s, HTTP wall 58.6s,
//     34/76 sources settled at the cut, 8 queued >10s, 11 zero-card, and
//     every post-race phase window already 0 (deadline dead on arrival).
// Two root causes fixed:
//   1. budget + hard-ship gates measured from raceT0 — pre-race work
//      (hydration ≤2.5s, sweep-slot queue ≤10s, TMDB /find) shifted the whole
//      ship ladder later by exactly that amount. Now anchored to resolveT0.
//   2. 15 in-budget chains starved the 0.1-CPU loop (Task 134's own sandbox
//      finding, until now only applied to ≤10s budgets). Default now 6 for
//      every budget; env hatch STREAM_MAX_CONCURRENT_SOURCES still wins.
// Plus the config-UI boot: modulepreload hints so the 730KB bundle and its
// react graph fetch in parallel instead of 3-4 serial discovery round trips.

import { readFileSync, readdirSync as fs_readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resolverSrc = readFileSync(join(root, 'src/utils/StreamResolver.js'), 'utf8');
const indexSrc = readFileSync(join(root, 'src/index.js'), 'utf8');
const htmlSrc = readFileSync(join(root, 'public/configure.html'), 'utf8');
const storeSrc = readFileSync(join(root, 'src/utils/streamCacheStore.cjs'), 'utf8');

let passed = 0, failed = 0;
const ok = (name, cond, detail) => {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.error(`  FAIL ${name}`); }
};

// ─── 1. budget gate anchored to resolveT0 (the whole-response deadline) ───
ok('budget gate measures from resolveT0 (elapsedTotal)',
  resolverSrc.includes('const elapsedTotal = Date.now() - resolveT0;'));
ok('raw-budget gate uses elapsedTotal, not race-elapsed (Task 640 block form, flag set for the reserve sampler)',
  resolverSrc.includes('if (elapsedTotal >= CLIENT_BUDGET_MS) { lateShipFired = true; return raceFinish(false); }'));
ok('hard-ship gate uses elapsedTotal (resolveT0-anchored)',
  resolverSrc.includes('if (HARD_SHIP_MS > 0 && elapsedTotal >= HARD_SHIP_MS) {'));
ok('hard-ship log names the total and race segments',
  resolverSrc.includes('hard ship at ${elapsedTotal}ms total (race ${elapsed}ms)'));

// ─── 2. early-ship gates keep their race-relative convergence windows ───
ok('early-ship gate still race-relative (elapsed)',
  /EARLY_SHIP_AFTER_MS > 0 && elapsed >= EARLY_SHIP_AFTER_MS/.test(resolverSrc));
ok('late early-ship gate still race-relative (elapsed)',
  /EARLY_SHIP_LATE_MS > 0 && elapsed >= EARLY_SHIP_LATE_MS/.test(resolverSrc));
ok('wave-0 protection untouched on the early-ship gate',
  resolverSrc.includes('wave0Settled >= wave0Ids.size'));

// ─── 3. concurrency: 10 everywhere by default (Task 616 A/B measured), env hatch intact ───
ok('in-budget concurrency default is 10 (Task 616: 27→53 started, 21→35 productive measured)',
  resolverSrc.includes("parseInt(process.env.STREAM_MAX_CONCURRENT_SOURCES, 10) || 10)"));
ok('old short-budget ternary removed (no 15 fallback)',
  !resolverSrc.includes('shortConfigBudget ? 6 : 15'));
ok('stale shortConfigBudget variable gone',
  !resolverSrc.includes('const shortConfigBudget'));
ok('env escape hatch still parsed with Math.max floor',
  /const MAX_CONCURRENT_SOURCES = Math\.max\(1,\s*\n\s*parseInt\(process\.env\.STREAM_MAX_CONCURRENT_SOURCES, 10\) \|\| 10\)/.test(resolverSrc));

// ─── 4. Task 390 pins must keep holding (reserve scaling, armed floor) ───
ok('reserve still scales with the budget (Task 391 contract)',
  resolverSrc.includes('const budgetAwareReserveMs = Math.min(5000, Math.max(1200, Math.ceil(CLIENT_BUDGET_MS / 3)));'));
ok('hard-ship line still always armed (floor 1200ms)',
  resolverSrc.includes('const HARD_SHIP_MS = Math.max(1200, CLIENT_BUDGET_MS - HARD_SHIP_RESERVE_MS);'));

// ─── 4b. Task 439b: ship-time sweep-slot release (refresh-during-tail 429 fix) ───
// MEASURED on prod v1.9.230: Spider-Man cold round shipped 9 cards at 45.2s,
// then the IMMEDIATE warm refresh queued 10s and answered HTTP 429 — the
// slot was held until EVERY tail chain settled (minutes at cap 6 / 45s
// per-source chains). The slot must free at ship; late tail settles must
// never double-release (a second concurrent sweep's slot could be stolen).
ok('slot released at ship time (post-race synchronous block)',
  resolverSrc.includes('if (sweepChecker && !sweepSlotOpen) {'));
ok('ship release unbinds the checker then frees the slot',
  /sweepSlotOpen = true;\s*\n\s*sweepUnbind\(sweepChecker\);\s*\n\s*sweepReleaseSlot\(\);/.test(resolverSrc));
ok('checker is flag-guarded against double-release',
  resolverSrc.includes('if (sweepSlotOpen) return false;'));
ok('checker flags itself on the natural all-settled path too',
  resolverSrc.includes('if (settledCount >= scheduledSources.length) { sweepSlotOpen = true; return true; }'));
ok('sweepBindReleaseTo returns the wrapped checker (unbindable)',
  resolverSrc.includes('sweepChecker = sweepBindReleaseTo(') && /function sweepBindReleaseTo\(checker\) \{[\s\S]*?return wrapped;/.test(resolverSrc));
ok('sweepUnbind exists and never releases',
  /function sweepUnbind\(wrapped\) \{\s*\n\s*sweepSettleCheckers\.delete\(wrapped\);\s*\n\}/.test(resolverSrc));
ok('acquisition is budget-bounded (Task 637 queue shape: marker + caller-decided 429)',
  resolverSrc.includes('const slotOutcome = await acquireSweepSlot(queueCapMs);') && resolverSrc.includes("slotOutcome === 'expired'"));
ok('queue wait capped by the user budget share (2s floor)',
  /const queueCapMs = Math\.max\(2000, Math\.min\(SWEEP_WAIT_MS, Math\.floor\(budgetRemainingMs \* SWEEP_QUEUE_BUDGET_SHARE\)\)\);/.test(resolverSrc));
ok('expired queue runs a shared dash; 429 only when dashes are saturated',
  /if \(sweepDashCount >= SWEEP_DASH_MAX\) \{[\s\S]{0,220}err\.statusCode = 429;/.test(resolverSrc) && /sweepDashLease = sweepDashAcquire\(\);/.test(resolverSrc));
ok('dash lease released at ship (no counter leak; safety timer as belt)',
  /if \(sweepDashLease\) \{ sweepDashRelease\(sweepDashLease\); sweepDashLease = null; \}/.test(resolverSrc) && /setTimeout\(\(\) => sweepDashRelease\(lease\), SWEEP_SAFETY_MS\)/.test(resolverSrc));
ok('in-budget cap shares the CPU envelope across concurrent sweeps',
  /sweepActive > 1 \? Math\.min\(SWEEP_SHARE_CAP, MAX_CONCURRENT_SOURCES\) : MAX_CONCURRENT_SOURCES/.test(resolverSrc));
ok('draining tails throttle while dashes run too (tail condition widened)',
  /\(sweepActive > 0 \|\| sweepDashCount > 0\) \? TAIL_CAP_WHILE_RACING/.test(resolverSrc));
ok('CLIENT_BUDGET_MS declared before the queue-bound use (no TDZ)',
  resolverSrc.indexOf('const CLIENT_BUDGET_MS') < resolverSrc.indexOf('const budgetRemainingMs'));

// ─── 4c. Task 637: adapter inner guards follow the configured ceiling ───
// MEASURED on prod 1.9.453 (STEPS tt14413964): vidlink2's fixed 25s inner race
// fired null 0.3s BEFORE the API answered (~25.3s) — 3 direct streams
// discarded, count 0; the warm re-probe returned the same 3 cards in 1.2s.
// Same fixed-timer shape existed in 26 adapters (20-40s, the pre-Task-299
// era). The shared adapterGuardMs(ctx, fixed) helper widens every inner guard
// to at least the resolver's configured per-source cap; legacy installs
// (no max_timeout key) keep the fixed number byte-identical.
const { adapterGuardMs } = await import('../src/source/SourceGuard.js');
ok('SourceGuard: legacy install (no config) keeps the fixed cap byte-identical',
  adapterGuardMs({}, 25000) === 25000 && adapterGuardMs(undefined, 25000) === 25000 && adapterGuardMs({ addonConfig: {} }, 25000) === 25000);
ok('SourceGuard: 45s config widens the guard to the configured ceiling',
  adapterGuardMs({ addonConfig: { maxTimeoutSec: 45 } }, 25000) === 45000);
ok('SourceGuard: never below the 35s original per-source floor',
  adapterGuardMs({ addonConfig: { maxTimeoutSec: 5 } }, 25000) === 35000);
ok('SourceGuard: a larger fixed guard stays (NikaStream 40s class)',
  adapterGuardMs({ addonConfig: { maxTimeoutSec: 15 } }, 40000) === 40000);
const sourceDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'source');
const bareTimers = fs_readdirSync(sourceDir)
  .filter((f) => f.endsWith('.js') && f !== 'SourceGuard.js')
  .flatMap((f) => {
    const s = readFileSync(join(sourceDir, f), 'utf8');
    return /setTimeout\(\(\) => r\(null\), \d/.test(s) ? [f] : [];
  });
ok('no bare fixed inner race timers remain in src/source (all widened via adapterGuardMs)',
  bareTimers.length === 0, bareTimers.join(', ') || '');
const guardImporters = fs_readdirSync(sourceDir)
  .filter((f) => f.endsWith('.js') && f !== 'SourceGuard.js')
  .filter((f) => readFileSync(join(sourceDir, f), 'utf8').includes('adapterGuardMs(ctx,'))
  .filter((f) => !readFileSync(join(sourceDir, f), 'utf8').includes("from './SourceGuard.js'"));
ok('every converted adapter imports the shared helper (26 sites)', guardImporters.length === 0, guardImporters.join(', ') || '');

// ─── 5. config UI: modulepreload graph for instant boot (Task 616 re-pin:
// the hints are built via the i===1 ternary since Task 587 added boot-eyes;
// the jsV buster is hex (toString(16)) since the buster law unified)
ok('sendConfigureHtml injects modulepreload hints',
  indexSrc.includes("'preload\" as=\"script' : 'modulepreload'"));
ok('preload URL reuses the SAME jsV buster as the script rewrite (dedupe)',
  indexSrc.includes('const jsUrl = `/public/configure.js?v=${jsV || Date.now().toString(16)}`'));
ok('preload list covers the full react graph (react-dom + scheduler)',
  indexSrc.includes("'/public/vendor/react-dom.mjs'") && indexSrc.includes("'/public/vendor/scheduler.mjs'"));
ok('preload list covers subWipeGuard.js',
  indexSrc.includes("'/public/subWipeGuard.js'"));
ok('preloads injected before </head> in the served HTML',
  indexSrc.includes(".replace('</head>', `${preloads}</head>`)"));
ok('configure.html still has exactly one </head> (replace target unique)',
  (htmlSrc.match(/<\/head>/g) || []).length === 1);
ok('configure.html still boots the same script tag (buster rewritten at serve time)',
  /configure\.js\?v=[0-9a-f]*/.test(htmlSrc));

// ─── 6. the configured timeout still rides the request (wiring unchanged) ───
ok('stream route still normalizes addon config into ctx',
  indexSrc.includes('ctx.addonConfig = normalizedAddonConfig;'));
ok('resolver still reads maxTimeoutSec into the client budget',
  resolverSrc.includes('const configSec = ctx.addonConfig?.maxTimeoutSec;'));
ok('5s floor / 45s UI ceiling contract intact',
  resolverSrc.includes('Math.max(5000, Math.min(45_000, Math.round(configSec * 1000)))'));


// ─── 7. Task 439c/440: deep reserve + tail back-off + endgame quiet zone ───
// MEASURED on prod v1.9.231: race+tail contention fired the ship gates 4-7s
// past their line (R2 47.3s, R3 46.1s vs the user's 45s config) — the hard-
// ship reserve deepened (439c) and tails dropped to 3 chains while any race
// holds a sweep slot. MEASURED on prod v1.9.232 (Task 440): the 8s floor was
// STILL 1-2s short under peak contention (warm re-probe totalMs 44392 vs the
// 37000 line = 7.4s gate lateness; wall 45.8s) — the floor deepened to
// min(12000, budget/3) and a race now latches an ENDGAME QUIET ZONE for its
// final 8s before the line, during which every draining tail drops to 1
// chain (the lateness source itself throttles; in-flight chains never
// cancelled). MEASURED on prod 1.9.422 (Task 620): the Uprising class — walls
// 45.0/48.0/39.2s user-path, internal 37.1/44.4/44.1s, gate lateness now 10-11s
// under challenge contention + a THIRD additive phase (inLoopVerdictWait) +
// 4-7s card build/serialize for 60+ cards — the 440 contract math no longer
// fits INSIDE the budget. The floor deepens again to min(18000, budget×0.4):
// 45s→line 27s, 40s→24s, 30s→18s (≤15s budgets keep the exact 390 semantics),
// and the post-race reserve default moves 2000 → 10000 so the additive phases
// can never eat the card-build room.
ok('deep reserve floor: min(18000, budget*0.4) (Task 620; 440 was min(12000, budget/3))',
  resolverSrc.includes('const task439ReserveFloor = CLIENT_BUDGET_MS > 15000 ? Math.min(18000, Math.ceil(CLIENT_BUDGET_MS * 0.4)) : 0;'));
ok('reserve picks max(budgetAware, task640 floor); env hatch still first',
  /parseInt\(process\.env\.STREAM_HARD_SHIP_RESERVE_MS, 10\) \|\| Math\.max\(budgetAwareReserveMs, task640ReserveFloor\)/.test(resolverSrc));

// ─── 4d. Task 640: the MEASURED adaptive hard-ship reserve ───
// MEASURED on prod 1.9.458 (owner: "make sure to get more streams in first
// try"): cold 45s rounds cut at the static 27s line with 1-12 of 43 chains
// settled and 0-4 cards built; the real user route returned 2-24 first-try
// streams vs 33-71 second-try. The static 620 floor covers the WORST post-cut
// cost; the adaptive reserve covers THIS deploy's measured p90+2500 — bounded
// [max(6000, budget*0.15), static floor], env hatch wins, <8 samples (fresh
// boot) keep the exact static floor, ≤15s budgets never read or record.
ok('adaptive reserve reads the measured window only when >=8 samples',
  resolverSrc.includes('this._hardShipPostCutMs.length >= 8'));
ok('adaptive reserve is p90+2500 (the margin covers p90->max spread)',
  resolverSrc.includes('p90 + 2500'));
ok('adaptive reserve can never drop below max(6000, budget*0.15) (line stays <=85% of budget)',
  resolverSrc.includes('Math.max(Math.max(6000, Math.ceil(CLIENT_BUDGET_MS * 0.15)), p90 + 2500)'));
ok('adaptive reserve is capped at the static 620 floor (only recovers patience, never extends)',
  resolverSrc.includes('task640ReserveFloor = Math.min(task439ReserveFloor, Math.max(Math.max(6000, Math.ceil(CLIENT_BUDGET_MS * 0.15)), p90 + 2500))'));
ok('adaptive reserve only active on >15s budgets (Task 390 static semantics preserved)',
  /if \(CLIENT_BUDGET_MS > 15000 && Array\.isArray\(this\._hardShipPostCutMs\)/.test(resolverSrc));
ok('fresh install keeps the exact static floor (task640ReserveFloor initializes to task439ReserveFloor)',
  resolverSrc.includes('let task640ReserveFloor = task439ReserveFloor;'));
ok('sampler records ONLY late-firing gates (hard ship + budget overrun; early ships excluded)',
  resolverSrc.includes('if (!allSettled && lateShipFired && CLIENT_BUDGET_MS > 15000) {') &&
  (resolverSrc.match(/lateShipFired = true;/g) || []).length === 2);
ok('hard-ship branch sets the sampler flag',
  /if \(HARD_SHIP_MS > 0 && elapsedTotal >= HARD_SHIP_MS\) \{\s*\n\s*lateShipFired = true;/.test(resolverSrc));
ok('sampler window bounded at 24 entries',
  resolverSrc.includes('if (arr640.length > 24) arr640.splice(0, arr640.length - 24);'));
ok('sampler rejects garbage deltas (finite, >=0, <120s)',
  /Number\.isFinite\(delta640\) && delta640 >= 0 && delta640 < 120000/.test(resolverSrc));
ok('sampler never blocks the response (try/catch, telemetry only)',
  /\} catch \{ \/\* telemetry only — never block the response \*\/ \}/.test(resolverSrc));
ok('the used line is observable: _lastHardShipLineMs stashed + /debug/stream echo',
  resolverSrc.includes('this._lastHardShipLineMs = HARD_SHIP_MS;') &&
  indexSrc.includes('hardShipLineMs: streamResolver._lastHardShipLineMs || null,') &&
  indexSrc.includes('hardShipSamples: Array.isArray(streamResolver._hardShipPostCutMs)'));
ok('no bare process.env hard-ship reserve read outside the hatch (adaptive path is the default)',
  (resolverSrc.match(/process\.env\.STREAM_HARD_SHIP_RESERVE_MS/g) || []).length === 1);

// ─── 9. Task 640b: the durable bundle key folds the CARD-SHAPE version ───
// MEASURED on prod 1.9.458→459: keyOf folded the addon VERSION, so every
// deploy wholesale-orphaned the durable rows (hydrates 0/18 on the 459 boot
// despite 200+ fresh rows) and each fresh boot re-ran the full starved sweep
// on every title — the owner's recurring "first try returns almost nothing
// after an update" class. The key now folds CARD_SHAPE_VERSION (bumped ONLY
// on a card-shape change — the Task-305 stale-shape protection preserved).
ok('durable key folds the CARD-SHAPE version, not the addon version',
  storeSrc.includes("const keyOf = (type, id) => `c${CARD_SHAPE_VERSION}:${type}:${id}`;"));
ok('the card-shape constant carries the bump contract',
  /const CARD_SHAPE_VERSION = '[0-9]+'/.test(storeSrc) && /card wire shape changed|bump ONLY when the card object shape changes/.test(storeSrc));
ok('setSchemaVersion is a compatibility no-op (nothing may fold the addon version into a durable key)',
  storeSrc.includes('function setSchemaVersion() { /* Task 640b: compatibility no-op') && !storeSrc.includes('let SCHEMA_V'));
ok('index.js no longer stamps the addon VERSION into the store',
  !indexSrc.includes('streamCacheStore.setSchemaVersion(VERSION)'));
ok('tail back-off: endgame (1) → racing (4) → idle (8) ladder intact (Task 616: racing 3→4 with the race cap at 10; Task 637 widened to include dashes)',
  resolverSrc.includes('Math.min(racesInEndgame > 0 ? TAIL_CAP_ENDGAME : ((sweepActive > 0 || sweepDashCount > 0) ? TAIL_CAP_WHILE_RACING : BACKGROUND_MAX_CONCURRENT), MAX_CONCURRENT_SOURCES)'));
ok('tail back-off env hatch present',
  resolverSrc.includes("parseInt(process.env.STREAM_TAIL_CAP_WHILE_RACING, 10) || 4"));
ok('idle tail keeps the full convergence cap (8)',
  resolverSrc.includes('const BACKGROUND_MAX_CONCURRENT = Math.max(1, parseInt(process.env.STREAM_BACKGROUND_MAX_CONCURRENT, 10) || 8);'));

// ─── 8. Task 440: the endgame quiet zone itself ───
ok('endgame tail cap hatch present (default 1)',
  resolverSrc.includes("parseInt(process.env.STREAM_TAIL_CAP_ENDGAME, 10) || 1"));
ok('endgame window hatch present (default 8s)',
  resolverSrc.includes("parseInt(process.env.STREAM_TAIL_ENDGAME_QUIET_MS, 10) || 8000"));
ok('endgame opens before the hard-ship line (RACE_ENDGAME_FROM_MS)',
  resolverSrc.includes('const RACE_ENDGAME_FROM_MS = Math.max(0, HARD_SHIP_MS - TAIL_ENDGAME_QUIET_MS);'));
ok('module-level endgame counter declared beside the sweep state',
  resolverSrc.includes('let racesInEndgame = 0;'));
ok('racing resolve latches into the endgame counter before any gate return',
  resolverSrc.includes('if (!raceEndgameLatched && elapsedTotal >= RACE_ENDGAME_FROM_MS) {') &&
  resolverSrc.includes('racesInEndgame++;'));
ok('endgame counter released exactly once at race finish',
  resolverSrc.includes('if (raceEndgameLatched && !raceEndgameReleased) { raceEndgameReleased = true; racesInEndgame--; }'));

console.log(`\ntask439_timeout_unit: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
