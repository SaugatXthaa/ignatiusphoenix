// Task 182 (rebased) — E2E verification of the movielinkbd recovery fix:
// movie (Inception 27205) + series (Squid Game S2E1 tmdb 93405, GoT S1E1 tmdb 1399)
import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/package.json');
const mlbd = require('/home/z/my-project/phoenix-analysis/src/nuvio/movielinkbd.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

async function probe206(url, tag) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(25000) });
    const ct = r.headers.get('content-type') || '';
    const ar = r.headers.get('accept-ranges') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    console.log(`  [${tag}] ${r.status} ${ct} accept-ranges=${ar} bytes=${buf.length}`);
    return r.status === 206 && /video|octet/.test(ct);
  } catch (e) {
    console.log(`  [${tag}] probe error: ${String(e.message || e).slice(0, 80)}`);
    return false;
  }
}

async function round(label, tmdbId, type, season, episode) {
  console.log(`\n===== ${label} =====`);
  const t0 = Date.now();
  const streams = await mlbd.getStreams(tmdbId, type, season, episode, null);
  console.log(`count=${streams.length} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  let allOk = streams.length > 0;
  for (const s of streams.slice(0, 4)) {
    console.log('  card:', s.name, '|', (s.filename || '').slice(0, 70));
    if (s.subtitles?.length) console.log('    subs:', s.subtitles.map(x => x.lang).join(', '));
    const ok = await probe206(s.url, s.quality || 'q');
    if (!ok) allOk = false;
  }
  return allOk;
}

const results = {
  'Inception movie': await round('Inception (movie, 27205)', '27205', 'movie', null, null),
  'SquidGame S2E1': await round('Squid Game S2E1 (tv, 93405)', '93405', 'tv', 2, 1),
  'GoT S1E1': await round('Game of Thrones S1E1 (tv, 1399)', '1399', 'tv', 1, 1),
};
console.log('\n===== SUMMARY =====');
let pass = true;
for (const [k, v] of Object.entries(results)) { console.log(`${v ? 'PASS' : 'FAIL'} ${k}`); if (!v) pass = false; }
process.exit(pass ? 0 : 1);
