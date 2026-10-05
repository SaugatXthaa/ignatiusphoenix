// Task 182 (rebased) — local E2E of the patched zxcstream (10th-rotation route)
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const zxc = require('/home/z/my-project/phoenix-analysis/src/nuvio/zxcstream.cjs');

console.log('exports:', Object.keys(zxc));
const fn = zxc.getStreams || zxc.default?.getStreams;
if (typeof fn !== 'function') { console.log('no getStreams export — inspect'); process.exit(2); }

async function round(label, tmdbId, type, season, episode, imdbId) {
  console.log(`\n===== ${label} =====`);
  const t0 = Date.now();
  const streams = await fn(tmdbId, type, season, episode, imdbId, {});
  console.log(`count=${streams.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  for (const s of streams.slice(0, 3)) {
    console.log('  card:', (s.name || s.title || '').slice(0, 80));
    const u = s.url || '';
    if (/m3u8/.test(u)) {
      const r = await fetch(u, { headers: s.headers || {}, signal: AbortSignal.timeout(20000) }).catch(() => null);
      if (r) {
        const body = await r.text();
        console.log(`    master fetch: ${r.status} ${r.headers.get('content-type')} | #EXTM3U=${body.startsWith('#EXTM3U')} variants=${(body.match(/\.m3u8/g) || []).length} subs=${(body.match(/SUBTITLES/g) || []).length}`);
      } else console.log('    master fetch failed');
    } else {
      console.log('    url:', u.slice(0, 90));
    }
  }
  return streams.length > 0;
}

const a = await round('Inception movie (27205)', '27205', 'movie', null, null, 'tt1375666');
const b = await round('Breaking Bad S1E1 (1396)', '1396', 'tv', 1, 1, 'tt0903747');
console.log('\n===== SUMMARY =====');
console.log(`movie: ${a ? 'PASS' : 'FAIL'} | series: ${b ? 'PASS' : 'FAIL'}`);
process.exit(a && b ? 0 : 1);
