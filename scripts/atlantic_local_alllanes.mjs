// Local full-lane Atlantic engine run: every lane, every delivered height.
// Uses the repo adapter directly (signing included), sandbox egress.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const atl = require('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

const TITLES = [
  { name: 'Dune2', type: 'movie', tmdb: 693134 },
  { name: 'IronMan', type: 'movie', tmdb: 1726 },
];

for (const t of TITLES) {
  console.log(`\n======== ${t.name} (${t.type} tmdb:${t.tmdb}) ========`);
  const t0 = Date.now();
  const logs = [];
  const origLog = console.log;
  console.log = (...a) => { const s = a.join(' '); if (/Atlantic/.test(s)) logs.push(s); };
  try {
    const streams = await atl.getStreamsShared(String(t.tmdb), t.type, t.type === 'tv' ? 1 : null, t.type === 'tv' ? 1 : null, {
      title: t.name === 'Dune2' ? 'Dune: Part Two' : 'Iron Man',
      year: t.name === 'Dune2' ? 2024 : 2008,
      fetcher: null,
      ctx: null,
    });
    console.log = origLog;
    console.log(`wall=${Date.now() - t0}ms cards=${(streams || []).length}`);
    for (const s of streams || []) {
      console.log(`  - ${(s.quality || '?').padEnd(7)} ${(s.title || '').slice(0, 70)}`);
    }
    console.log('--- lane logs ---');
    for (const l of logs) if (/: ok|: null|top-child|splash|decoy|heal|cards in|up to|roster heights/.test(l)) console.log('  ' + l.slice(0, 150));
  } catch (e) {
    console.log = origLog;
    console.log('engine error:', e?.message || e);
  }
}
console.log('\nprobe done');
