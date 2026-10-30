#!/usr/bin/env node
// Task 190u — multishows scraper e2e from the sandbox (direct got-scraping
// egress). Validates the full upstream chain: search → detail → embed →
// filesforever → per-host AES → masters. If this delivers, the upstream is
// healthy and prod's zero is purely transport (egress + dead relays).
const mod = require('../src/nuvio/multishows.cjs');

(async () => {
  const payload = JSON.stringify({ name: 'Inception', year: 2010 });
  const t0 = Date.now();
  try {
    const streams = await mod.getStreams(payload, 'movie', null, null);
    console.log(`\ngetStreams → ${Array.isArray(streams) ? streams.length : 'non-array'} stream(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    for (const s of (streams || []).slice(0, 5)) console.log(`  [${s.quality || '?'}] ${String(s.title || s.name || '').slice(0, 80)} :: ${String(s.url || '').slice(0, 70)}`);
  } catch (e) { console.error('threw:', e?.message); }
  console.log('\n--- trace tail ---');
  for (const t of (mod._trace || []).slice(-12)) console.log(' ', t);
  process.exit(0);
})();
