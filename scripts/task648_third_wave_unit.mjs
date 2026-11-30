#!/usr/bin/env node
// Task 648 — THIRD WAVE unit floor (the cold-episode zero-picker fix).
//
// Prod evidence (1.9.467): GoT S1E2 cold round answered 0 tracks @27.1s while
// warm R2 delivered 83 — both early wave cuts (3s/7.5s) found nothing settled,
// the fall-through rode the FULL fan past the route's 22s SUBS_RACE_MS, and
// the player got a 200-with-zero picker ("no any single subtitles").
// The fix: a THIRD sliding cut (SUBS_THIRD_WAVE_MS, default 7500 → 15s
// cumulative) ships claimed rows from anything settled by 15s; only a
// 15s-still-empty cut falls through to the full fan.
//
// This floor asserts the wiring (source law) and runs a LIVE local engine
// round on a cold title asserting the wave machinery ships inside the window.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const SRC = new URL('../src/utils/subtitleProviders.js', import.meta.url).pathname;
const src = readFileSync(SRC, 'utf8');
let pass = 0, fail = 0;
const t = (name, cond) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name}`); } };

console.log('== structural law ==');
t('THIRD_WAVE_MS constant defined with 3500 default via envMs (0 = honest kill switch)',
  /const THIRD_WAVE_MS = Math\.max\(0,\s*envMs\(process\.env\.SUBS_THIRD_WAVE_MS,\s*3500\)\)/.test(src));
t('wave knobs honor explicit 0 (envMs, not ||-default)',
  /envMs\(process\.env\.SUBS_FIRST_WAVE_MS, 3000\)/.test(src)
  && /envMs\(process\.env\.SUBS_SECOND_WAVE_MS, 4500\)/.test(src));
t('env kill-switch documented (SUBS_THIRD_WAVE_MS=0 restores old behavior)',
  /SUBS_THIRD_WAVE_MS=0 restores/.test(src));
t('third wave cut races allSettledP against THIRD_WAVE_MS',
  /THIRD_WAVE_MS > 0[\s\S]{0,200}Promise\.race\(\[\s*allSettledP\.then\(\(\) => true\),[\s\S]{0,120}THIRD_WAVE_MS\)\)/.test(src));
t('third cut only fires when the SECOND cut also found nothing',
  /if \(!hasCands && SECOND_WAVE_MS > 0\) \{[\s\S]*?if \(!hasCands && THIRD_WAVE_MS > 0\) \{/.test(src));
t('third cut re-reads the aligned settled list (index-aligned law kept)',
  (src.match(/doneList = alignedList\(\);/g) || []).length >= 3);
t('waveAt accumulates all three cut windows',
  /waveAt = FIRST_WAVE_MS \+ SECOND_WAVE_MS \+ THIRD_WAVE_MS/.test(src));
t('ship condition unchanged: !fanWon && hasCands ships claimed rows',
  /if \(!fanWon && hasCands\) \{\s*settled = doneList;/.test(src));
t('fall-through to full fan only when no cut produced candidates',
  /if \(!settled\) settled = await allSettledP;/.test(src));

console.log('== syntax ==');
try {
  execFileSync(process.execPath, ['--check', SRC], { stdio: 'pipe' });
  t('node --check subtitleProviders.js', true);
} catch (e) { t(`node --check subtitleProviders.js (${String(e).slice(0, 60)})`, false); }

console.log('== live wave-path proof (deterministic slow-fan harness) ==');
// Delay-stubbed fetcher: EVERY upstream call takes +8s before the real
// request. With the default cut windows (3s/4.5s/3.5s → cuts at 3/7.5/11s):
//   - cuts 1 and 2 find NOTHING settled (providers answer at >=8s),
//   - the THIRD cut at 11s catches single-call providers (settled 8s)
//     and must SHIP claimed rows — the decision lands at 11s, leaving the
//     22s route race >10s of headroom for verify+build.
// NOTE the artificial per-call delay also inflates the wave-verify's
// in-flight-probe overrun (the harness delays EVERY probe by the same 8s),
// so total-wall here overstates production; the assertions target the DECISION
// (which cut fired) + tracks shipped, and the wall is recorded honestly.
// Run B (SUBS_THIRD_WAVE_MS=0, different title to dodge caches) must NOT take
// any wave path — it falls through to the full fan (proves the kill switch).
const DELAY_MS = 8_000;
const { Fetcher } = await import('../src/utils/Fetcher.js');
const { fetchProviderSubtitles } = await import('../src/utils/subtitleProviders.js');
const realFetcher = new Fetcher(console);
const slowFetcher = Object.create(realFetcher);
// The engine's search path rides fetcher.fetchWithTimeout (fget) — raw-node
// transport, NOT queuedFetch — so the stub must cover BOTH entry points.
slowFetcher.fetchWithTimeout = async function (ctx2, url, options = {}) {
  await new Promise((r) => setTimeout(r, DELAY_MS));
  return realFetcher.fetchWithTimeout.call(realFetcher, ctx2, url, options);
};
slowFetcher.queuedFetch = async function (ctx2, url, options = {}) {
  await new Promise((r) => setTimeout(r, DELAY_MS));
  return realFetcher.queuedFetch.call(realFetcher, ctx2, url, options);
};
const ctx = { hostUrl: 'http://localhost:0' };
const mkOpts = (tmdbId, type, season, episode, syncId) => ({
  tmdbId, type, season, episode,
  hostUrl: 'http://localhost:0', syncId,
  primaryLangs: ['en'], secondaryLangs: [], dual: false,
  keys: {}, keysDisabled: true,
  verifyInlineBudgetMs: 9000,
  excludeThrottled: true,
  shipDeadlineMs: 6000,
});

process.env.SUBS_FIRST_WAVE_MS = '3000';
process.env.SUBS_SECOND_WAVE_MS = '4500';
process.env.SUBS_THIRD_WAVE_MS = '3500';
const a0 = Date.now();
const A = await fetchProviderSubtitles(slowFetcher, ctx, mkOpts(1384216, 'movie', null, null, 'task648-runA'));
const aWall = Date.now() - a0;
const aWave = (A.logs || []).find((l) => /first-wave:/.test(l)) || '';
console.log(`  run A (third wave ON): wall=${aWall}ms tracks=${A.tracks.length} wave="${aWave.slice(0, 80)}"`);
t(`run A shipped tracks > 0 (${A.tracks.length})`, A.tracks.length > 0);
t('run A took the THIRD-WAVE path (decision at the 11s cut)', /settled at 11000ms/.test(aWave));
t(`run A decision+ship under the route race + overrun bound (< 40000ms harness-inflated, got ${aWall}ms)`, aWall < 40000);

process.env.SUBS_THIRD_WAVE_MS = '0';
const b0 = Date.now();
const B = await fetchProviderSubtitles(slowFetcher, ctx, mkOpts(209867, 'series', 1, 1, 'task648-runB'));
const bWall = Date.now() - b0;
const bWave = (B.logs || []).find((l) => /first-wave:/.test(l)) || '';
console.log(`  run B (kill switch ON): wall=${bWall}ms tracks=${B.tracks.length} wave="${bWave.slice(0, 80) || '(no wave — full fan)'}"`);
t('run B did NOT take any wave ship (kill switch restores fall-through)', !bWave);

console.log(`\nFLOOR: ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);
