#!/usr/bin/env node
// Task 245 — UNIT: the CONFIG-IDENTITY-SCOPED in-flight dedup contract.
//
// THE BUG (root cause of "all my config versions show the same/all sources,
// but diagnose is showing correct"): StreamResolver.resolve() deduped
// in-flight resolves on type+id ONLY. Stremio requests the SAME video from
// EVERY installed addon AT ONCE (main account + every config version), so
// every request after the first reused the FIRST request's in-flight
// promise — the AIO/main config's card set was served to the "PhoeniX Test"
// addon identity. Diagnose, pressed later in isolation, always showed the
// CORRECT version set — exactly the user's reports.
//
// THE FIX: the dedup key carries ctx.configIdentity (sync:<sid> for
// store-backed installs, cfg:<hash> for legacy embedded configs).
//   [1] different identities NEVER share a flight (each gets its own cards);
//   [2] the SAME identity still shares one flight (the dedup purpose);
//   [3] no identity → 'legacy' key (old callers behave as before);
//   [4] the resolve result now carries per-resolve { minTtlMs, partial,
//       sourceTimings } so routes never read raced instance state.
// Run: node scripts/task245_unit.mjs

import { StreamResolver } from '../src/utils/StreamResolver.js';

let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

const logger = { info: () => {}, log: () => {}, warn: () => {}, error: () => {} };
const ID = { id: 'tt1375666' }; // Inception — content only, never scraped here

function makeResolver() {
  const r = new StreamResolver(logger, {}, {});
  let flights = 0;
  // Stub the heavy internal resolve: each REAL flight (dedup miss) records
  // its own identity and returns distinguishable cards.
  r._resolveInternal = async (ctx, sources, type, id) => {
    const n = ++flights; // capture at ENTRY — the flight number is per-flight
    await new Promise((res) => setTimeout(res, 40)); // keep both calls overlapping
    return {
      streams: [{ title: `flight-${ctx.configIdentity || 'legacy'}` }],
      minTtlMs: 90_000 + n,
      partial: false,
      sourceTimings: [{ id: 'stub', status: 'ok', count: 1, durationMs: 1 }],
    };
  };
  r._flights = () => flights;
  return r;
}

console.log('══ A. different config identities NEVER share a flight ══');
{
  const r = makeResolver();
  const [main, test] = await Promise.all([
    r.resolve({ configIdentity: 'sync:u-main', addonConfig: {} }, [{ id: 'cinewave' }], 'movie', ID),
    r.resolve({ configIdentity: `sync:${'u-main'}-vtest`, addonConfig: {} }, [{ id: 'anikototv' }], 'movie', ID),
  ]);
  const mainTitle = main.streams[0]?.title || '';
  const testTitle = test.streams[0]?.title || '';
  t('main flight got main cards', mainTitle === 'flight-sync:u-main', mainTitle);
  t('version flight got VERSION cards (not main\'s)', testTitle === 'flight-sync:u-main-vtest', testTitle);
  t('two real flights ran (no sharing)', r._flights() === 2, `flights=${r._flights()}`);
}

console.log('══ B. the SAME identity still shares one flight (dedup purpose kept) ══');
{
  const r = makeResolver();
  const [a, b] = await Promise.all([
    r.resolve({ configIdentity: 'sync:u-main', addonConfig: {} }, [{ id: 'cinewave' }], 'movie', ID),
    r.resolve({ configIdentity: 'sync:u-main', addonConfig: {} }, [{ id: 'cinewave' }], 'movie', ID),
  ]);
  t('same identity → same shared flight (one real run)', r._flights() === 1, `flights=${r._flights()}`);
  t('both callers got the same card set', a.streams[0]?.title === b.streams[0]?.title);
}

console.log('══ C. no identity → legacy key (old callers unchanged) ══');
{
  const r = makeResolver();
  const [a, b] = await Promise.all([
    r.resolve({ addonConfig: {} }, [{ id: 'x' }], 'movie', ID),
    r.resolve({ addonConfig: {} }, [{ id: 'x' }], 'movie', ID),
  ]);
  t('legacy callers still dedup together', r._flights() === 1, `flights=${r._flights()}`);
  t('legacy card tagged legacy', a.streams[0]?.title === 'flight-legacy', a.streams[0]?.title);
  // legacy must NOT share with a sync identity
  await r.resolve({ configIdentity: 'sync:other', addonConfig: {} }, [{ id: 'x' }], 'movie', ID);
  t('legacy flight not shared with sync identity', r._flights() === 2, `flights=${r._flights()}`);
}

console.log('══ D. per-resolve telemetry in the result (instance-state race killed) ══');
{
  const r = makeResolver();
  const res = await r.resolve({ configIdentity: 'sync:a', addonConfig: {} }, [{ id: 'x' }], 'movie', ID);
  t('result.minTtlMs is a finite number', Number.isFinite(res.minTtlMs), String(res.minTtlMs));
  t('result.partial boolean present', typeof res.partial === 'boolean', String(res.partial));
  t('result.sourceTimings array present', Array.isArray(res.sourceTimings));
  // distinct per flight:
  const r2 = makeResolver();
  const [x, y] = await Promise.all([
    r2.resolve({ configIdentity: 'sync:a', addonConfig: {} }, [{ id: 'x' }], 'movie', ID),
    r2.resolve({ configIdentity: 'sync:b', addonConfig: {} }, [{ id: 'x' }], 'movie', ID),
  ]);
  t('concurrent flights carry DISTINCT minTtlMs (no cross-write)', x.minTtlMs !== y.minTtlMs, `${x.minTtlMs} vs ${y.minTtlMs}`);
}

console.log('══ E. different content ids under one identity still dedupe separately ══');
{
  const r = makeResolver();
  await Promise.all([
    r.resolve({ configIdentity: 'sync:a', addonConfig: {} }, [{ id: 'x' }], 'movie', { id: 'tt111' }),
    r.resolve({ configIdentity: 'sync:a', addonConfig: {} }, [{ id: 'x' }], 'movie', { id: 'tt222', season: 1, episode: 2 }),
  ]);
  t('tt111 vs tt222:S1:E2 → two flights', r._flights() === 2, `flights=${r._flights()}`);
}

console.log(`\n═══ ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
