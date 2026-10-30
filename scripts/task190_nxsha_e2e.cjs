#!/usr/bin/env node
// Task 190o — nxsha sandbox e2e: Tier A proved the API answers valid _hash
// payloads here. If getStreams delivers, nxsha is protocol-OK and prod's zero
// is purely the Render-egress 403 + dead relay ladder.
const mod = require('../src/nuvio/nxsha.cjs');

(async () => {
  const t0 = Date.now();
  try {
    // nxsha is TMDB-keyed; Frieren = 209867 (anime tier) + Inception 27205 (movie)
    for (const [label, desc, type, s, e] of [
      ['Frieren S1E1', { title: "Frieren: Beyond Journey's End", year: 2023, tmdbId: '209867' }, 'tv', 1, 1],
      ['Inception', { title: 'Inception', year: 2010, tmdbId: '27205' }, 'movie', null, null],
    ]) {
      try {
        const streams = await mod.getStreams(desc, type, s, e);
        console.log(`[${label}] → ${Array.isArray(streams) ? streams.length : 'non-array'} stream(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        for (const st of (streams || []).slice(0, 3)) console.log(`   [${st.quality || '?'}] ${String(st.title || st.name || '').slice(0, 60)}`);
      } catch (e2) { console.log(`[${label}] threw:`, e2?.message); }
    }
  } finally { process.exit(0); }
})();
