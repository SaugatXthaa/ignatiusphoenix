// Task 360 — multi-title per-source diagnosis for the 5 verify-first sources
// (desiflix, videasy, moviesmod, gogoanime, movieshuntv2) through the REAL
// local /debug/source chain. Movies: Inception tt1375666, Dune tt15239678,
// Dark Knight tt0468569. Series: Breaking Bad tmdb:1396:1:1.
const BASE = process.env.BASE || 'http://127.0.0.1:7161';
const SOURCES = (process.env.SOURCES || 'desiflix,videasy,moviesmod,gogoanime,movieshuntv2').split(',');
const TITLES = [
  ['movie', 'tt1375666', 'Inception'],
  ['movie', 'tt15239678', 'Dune2'],
  ['movie', 'tt0468569', 'DarkKnight'],
  ['series', 'tmdb:1396:1:1', 'BreakingBadS1E1'],
];

const out = {};
for (const sid of SOURCES) {
  out[sid] = [];
  for (const [type, id, label] of TITLES) {
    const t0 = Date.now();
    try {
      const res = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(90000) });
      const d = await res.json();
      const streams = d.streams || d.cards || [];
      const sample = streams.slice(0, 2).map(s => ({
        name: s.name, title: (s.title || '').slice(0, 60),
        url: (s.url || '').slice(0, 90),
        desc: (s.description || '').slice(0, 80),
      }));
      out[sid].push({ label, status: res.status, count: streams.length, ms: Date.now() - t0,
        keys: Object.keys(d).filter(k => !['streams', 'cards'].includes(k)).slice(0, 8),
        err: d.error || d.note || null, sample });
      console.log(`  ${sid.padEnd(14)} ${label.padEnd(16)} count=${String(streams.length).padStart(3)} ${((Date.now() - t0) / 1000).toFixed(1)}s ${d.error ? `ERR=${String(d.error).slice(0, 90)}` : ''}`);
    } catch (e) {
      out[sid].push({ label, error: String(e).slice(0, 120), ms: Date.now() - t0 });
      console.log(`  ${sid.padEnd(14)} ${label.padEnd(16)} FETCH-FAIL ${String(e).slice(0, 80)}`);
    }
  }
}
import { writeFileSync } from 'fs';
writeFileSync('/home/z/my-project/scripts/task360_probe5_results.json', JSON.stringify(out, null, 2));
console.log('\nsaved task360_probe5_results.json');
