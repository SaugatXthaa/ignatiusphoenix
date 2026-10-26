// Task 363 — cineby/vidly pool walk live measurement (sandbox egress).
// Measures the CURRENT walk shape (servers list, tokenDead cadence, mints,
// collected) across 3 titles to calibrate the deepening knobs.
'use strict';
const path = require('path');
const vidly = require(path.join(__dirname, '..', 'src', 'nuvio', 'vidly.cjs'));

const TITLES = [
  { id: 27205, kind: 'movie', label: 'Inception' },
  { id: 278, kind: 'movie', label: 'Shawshank' },
  { id: 1396, kind: 'tv', season: 1, episode: 1, label: 'Breaking Bad S1E1' },
];

(async () => {
  for (const t of TITLES) {
    const t0 = Date.now();
    try {
      const streams = await vidly.getStreams(t.id, t.kind, t.season, t.episode);
      console.log(`[${t.label}] ${streams.length} streams in ${Date.now() - t0}ms`);
      for (const s of streams.slice(0, 20)) console.log('   ', (s.quality || '?').padEnd(6), (s.title || '').slice(0, 40), '→', String(s.url).slice(0, 80));
    } catch (e) { console.log(`[${t.label}] ERR`, e.message); }
    await new Promise(r => setTimeout(r, 1500));
  }
})();
