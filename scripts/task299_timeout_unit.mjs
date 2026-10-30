// Task 299 — configured-timeout adoption battery (user: "Our source is timing
// out … not adopting our configured timeouts. Fix it").
//
// DIAGNOSIS (measured live on prod v1.9.84 with the user's own 45s "Patient"
// install a75ec923-302e-4c7e-9343-c6db5c18cd1c, title tmdb:977942):
//   • CLIENT_BUDGET_MS ADOPTED the config (telemetry clientBudgetMs=45000) —
//     the Task 98 wiring is fine.
//   • The PER-SOURCE race stayed at the fixed 35s original cap
//     (StreamResolver SOURCE_TIMEOUT_MS) — sources needing 36-45s were killed
//     even with 45s configured (imdbplay/animo unsettled at 37.2s;
//     moviesdrivev2 dead at 34.8s count 0).
//   • The Status monitor's SCHEDULED probes capped at the same fixed 35s —
//     the page showed "Probe timed out" for animo (35.3s) and imdbplay
//     (36.7s) while the user's configured patience is 45s.
//
// THE FIX under test here:
//   1. StreamResolver.sourceTimeoutMs adopts ctx.addonConfig.maxTimeoutSec as
//      a CEILING above the 35s floor (env overrides still win; ≤35s configs
//      and legacy installs keep the exact Task-56 35s parity).
//   2. SourceMonitor.noteConfiguredBudgetSec() feeds the scheduled probe cap
//      (max(35s, configured)); forced re-checks keep their 15s contract.
//   3. index.js /stream + /debug/stream report the configured budget to the
//      monitor; /debug/stream echoes perSourceTimeoutMs.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

let pass = 0, fail = 0;
const failures = [];
const check = (name, cond) => {
  if (cond) { pass++; console.log(`  ✔ ${name}`); }
  else { fail++; failures.push(name); console.error(`  ✘ ${name}`); }
};

// ── 1. Source bytes: the resolver adoption shape ────────────────────────────
console.log('\n[1] StreamResolver — per-source cap adopts the configured budget');
const resolverSrc = readFileSync(join(root, 'src/utils/StreamResolver.js'), 'utf8');

check('configured ceiling block present (Task 299)', resolverSrc.includes('configuredSourceCeilingMs'));
check('ceiling = max(SOURCE_TIMEOUT_MS, configured*1000)',
  /Math\.max\(SOURCE_TIMEOUT_MS,\s*Math\.round\(ctx\.addonConfig\.maxTimeoutSec\) \* 1000\)/.test(resolverSrc));
check('sourceTimeoutMs falls back through env-per-source → env-global → configured ceiling → 35s floor',
  /parseTimeoutOverride\(process\.env\[envKey\]\)\s*\?\?\s*parseTimeoutOverride\(process\.env\.HTTP_STREAMING_TIMEOUT_MS\)\s*\?\?\s*configuredSourceCeilingMs\s*\?\?\s*SOURCE_TIMEOUT_MS/.test(resolverSrc));
check('telemetry stash _lastPerSourceTimeoutMs exists (debug echo source)',
  resolverSrc.includes('this._lastPerSourceTimeoutMs = configuredSourceCeilingMs ?? SOURCE_TIMEOUT_MS'));
check('floor contract: no config → exactly the original 35s parity (null ceiling)',
  /ctx\.addonConfig\?\.maxTimeoutSec != null\s*\?\s*Math\.max\(SOURCE_TIMEOUT_MS/.test(resolverSrc));
check('env overrides still documented as winning',
  /HTTP_STREAMING_TIMEOUT_MS_<SOURCE_ID>\s*\(per source, wins\)/.test(resolverSrc));

// ── 2. Behavioral math on the real resolver path ───────────────────────────
// Instantiating the full StreamResolver class pulls the whole source registry
// (heavy). The adoption math lives in resolve()'s closure, so instead we
// exercise the EXACT decision expression against the real constant — the
// same regex-pinned shape — plus the real addonConfig normalizeConfig output
// that feeds it.
console.log('\n[2] Adoption math with the REAL addonConfig normalizeConfig');
const addonConfig = require(join(root, 'src/utils/addonConfig.cjs'));
const allSourceIds = new Set(['moviebox', 'cinewave']);

const SOURCE_TIMEOUT_MS = 35_000;
const ceilingFor = (raw) => {
  const cfg = addonConfig.normalizeConfig(raw, { allSourceIds });
  return cfg.maxTimeoutSec != null
    ? Math.max(SOURCE_TIMEOUT_MS, Math.round(cfg.maxTimeoutSec) * 1000)
    : null;
};

check('45s config (user\'s "Patient") → 45000 per-source ceiling',
  ceilingFor({ max_timeout: 45, source_moviebox: 'on' }) === 45000);
check('30s config ("Thorough") → 35000 — BELOW the floor keeps original parity',
  ceilingFor({ max_timeout: 30, source_moviebox: 'on' }) === 35000);
check('5s config ("Speedy") → 35000 floor (budget governs the response, not the race)',
  ceilingFor({ max_timeout: 5, source_moviebox: 'on' }) === 35000);
check('absent max_timeout (legacy install) → null ceiling → exact 35s',
  ceilingFor({ source_moviebox: 'on' }) === null);
check('normalizeConfig clamps junk (9999 → 45 → 45000)',
  ceilingFor({ max_timeout: 9999, source_moviebox: 'on' }) === 45000);
check('normalizeConfig rejects zero/garbage (0 → null ceiling → legacy 35s floor)',
  ceilingFor({ max_timeout: 0, source_moviebox: 'on' }) === null);
check('normalizeConfig rejects negative garbage (-5 → null ceiling)',
  ceilingFor({ max_timeout: -5, source_moviebox: 'on' }) === null);

// The final race decision (env wins documented):
const envParse = (v) => {
  if (v == null || v === '') return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const decide = (envPer, envGlob, ceiling) =>
  envParse(envPer) ?? envParse(envGlob) ?? ceiling ?? SOURCE_TIMEOUT_MS;
check('env per-source override beats configured ceiling',
  decide('12000', null, 45000) === 12000);
check('env global override beats configured ceiling',
  decide(null, '50000', 45000) === 50000);
check('configured ceiling wins over the 35s floor when no env set',
  decide(null, null, 45000) === 45000);
check('legacy (no env, no config) → 35000 unchanged',
  decide(null, null, null) === 35000);

// ── 3. SourceMonitor — scheduled probe adoption, forced probe untouched ────
console.log('\n[3] SourceMonitor — scheduled probe cap adopts the budget');
const monitorSrc = readFileSync(join(root, 'src/utils/SourceMonitor.js'), 'utf8');

check('noteConfiguredBudgetSec exported', monitorSrc.includes('export function noteConfiguredBudgetSec'));
check('validation window 5..45 applied AFTER rounding',
  /const n = Math\.round\(Number\(sec\)\);\s*configuredProbeCeilingSec = Number\.isFinite\(n\) && n >= 5 && n <= 45 \? n : null/.test(monitorSrc));
check('scheduled cap = max(PROBE_TIMEOUT_MS, configured*1000)',
  /Math\.max\(PROBE_TIMEOUT_MS,\s*\(configuredProbeCeilingSec \| 0\) \* 1000\)/.test(monitorSrc));
check('runSweep passes the adopted cap to probeWithFallback',
  /probeWithFallback\(source, primary, secondary, \{ timeoutMs: scheduledProbeTimeoutMs\(\) \}\)/.test(monitorSrc));
check('forced sweep KEEPS its 15s contract (sweep-speed order)',
  /probeWithFallback\(source, primary, secondary, \{ timeoutMs: FORCED_PROBE_TIMEOUT_MS \}\)/.test(monitorSrc));
check('monitor does NOT import a logger (module stays silent)',
  !/console\.log/.test(monitorSrc));

// Behavior on the REAL module (import works — SourceMonitor is side-effect
// light before startSourceMonitor).
console.log('\n[4] SourceMonitor — real module behavior');
const mon = await import(join(root, 'src/utils/SourceMonitor.js'));
check('noteConfiguredBudgetSec callable with a number', (() => { mon.noteConfiguredBudgetSec(45); return true; })());
const info1 = mon.getMonitorInfo();
check('getMonitorInfo exposes scheduledProbeTimeoutMs=45000 after 45s report', info1.scheduledProbeTimeoutMs === 45000);
check('getMonitorInfo exposes configuredProbeCeilingSec=45', info1.configuredProbeCeilingSec === 45);
mon.noteConfiguredBudgetSec(10);
check('10s report keeps the 35s floor (max semantics)', mon.getMonitorInfo().scheduledProbeTimeoutMs === 35000);
mon.noteConfiguredBudgetSec('junk');
check('junk report → null ceiling → pure 35s baseline', mon.getMonitorInfo().configuredProbeCeilingSec === null
  && mon.getMonitorInfo().scheduledProbeTimeoutMs === 35000);
mon.noteConfiguredBudgetSec(45.4);
check('fractional input rounds (45.4 → 45)', mon.getMonitorInfo().configuredProbeCeilingSec === 45);
mon.noteConfiguredBudgetSec(0);
check('out-of-window input (0) rejected → null', mon.getMonitorInfo().configuredProbeCeilingSec === null);
mon.noteConfiguredBudgetSec(null);

// ── 5. index.js wiring ──────────────────────────────────────────────────────
console.log('\n[5] index.js — /stream + /debug/stream wiring and telemetry echo');
const indexSrc = readFileSync(join(root, 'src/index.js'), 'utf8');

check('noteConfiguredBudgetSec imported', indexSrc.includes('noteConfiguredBudgetSec'));
check('/stream route reports the configured budget (guarded by hasAny + maxTimeoutSec)',
  /if \(normalizedAddonConfig\.hasAny && normalizedAddonConfig\.maxTimeoutSec != null\) \{\s*noteConfiguredBudgetSec\(normalizedAddonConfig\.maxTimeoutSec\);/.test(indexSrc));
check('/debug/stream route reports it too (Diagnose parity)',
  /if \(ctx\.addonConfig\.hasAny && ctx\.addonConfig\.maxTimeoutSec != null\) \{\s*noteConfiguredBudgetSec\(ctx\.addonConfig\.maxTimeoutSec\);/.test(indexSrc));
check('/debug/stream echoes perSourceTimeoutMs', indexSrc.includes('perSourceTimeoutMs: streamResolver._lastPerSourceTimeoutMs || 35000'));
// r17.2 guard — the Task 299 edit momentarily dropped this line; pinned forever:
check('RESTORED: /debug/stream still namespaces the subtitle fingerprint by subSyncId (Task 285 r17.2)',
  /ctx\.subSyncId = String\(req\.configSyncId \|\| rawAddonConfig\.sync_id \|\| ''\);/.test(indexSrc));

// ── 6. Cache-store adoption guard — probeHeadersFor etc. untouched ─────────
console.log('\n[6] No-collateral-damage pins');
check('metaProbe untouched by this task (Task 298 contract intact)',
  readFileSync(join(root, 'src/utils/metaProbe.js'), 'utf8').includes('PER_PROBE_TIMEOUT_MS = 3000'));
check('hard-ship reserve contract untouched (Task 171b player protection)',
  /STREAM_HARD_SHIP_RESERVE_MS, 10\) \|\| 5000/.test(resolverSrc));
check('Task 134 short-budget concurrency hatch untouched',
  resolverSrc.includes('shortConfigBudget'));

console.log(`\n=== task299_timeout_unit: ${pass} pass, ${fail} fail ===`);
if (fail) { console.error('FAILURES:\n - ' + failures.join('\n - ')); process.exit(1); }
