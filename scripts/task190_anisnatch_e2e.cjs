#!/usr/bin/env node
// Task 190c — sandbox end-to-end through the REAL anisnatch scraper.
// Tier A proved got-scraping passes the CF gate here (home 200, api 200).
// If getStreams delivers cards in the sandbox, the prod zero is definitively
// the Render-egress + dead-relay class (nxsha-identical), not upstream death.
const mod = require('../src/nuvio/anisnatch.cjs');

(async () => {
const t0 = Date.now();
const descriptor = { title: "Frieren: Beyond Journey's End", year: 2023, tmdbId: '209867' };
try {
  const streams = await mod.getStreams(descriptor, 'tv', 1, 1);
  console.log(`\ngetStreams → ${Array.isArray(streams) ? streams.length : 'non-array'} stream(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  for (const s of (streams || []).slice(0, 5)) {
    console.log(`  [${s.quality || '?'}] ${String(s.title || s.name || '').slice(0, 70)} :: ${String(s.url || '').slice(0, 60)}`);
  }
  console.log(streams?.length ? 'VERDICT: UPSTREAM-DELIVERING (sandbox e2e)' : 'VERDICT: SANDBOX-ZERO (check logs above)');
} catch (e) {
  console.error('getStreams threw:', e?.message || e);
  console.log('VERDICT: SCRAPER-ERROR');
}
process.exit(0);
})();
