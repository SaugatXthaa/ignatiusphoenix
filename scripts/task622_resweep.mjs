// Task 622 — re-sweep the 19 "dead" lanes with wider probe titles:
//   movie: Oppenheimer (tmdb:872585), series: Breaking Bad S5E1 (tmdb:1396:5:1)
//   plus Frieren retained for anime lanes. Runs against the local server.
import { writeFileSync } from 'fs';

const BASE = process.env.SWEEP_BASE || 'http://127.0.0.1:7163';
const WAIT = parseInt(process.env.SWEEP_WAIT || '6000', 10);
const CONC = parseInt(process.env.SWEEP_CONC || '3', 10);

const LANES = (process.env.LANES || 'moviebox,animo,peckle,aether,playimdb,videasy,uhdmovies,animesdigital,onetouchtv,rogmovies,vivarium,nikastream,moviesdrivev2,animesalt,antarctica,animecube,gogoanime,cinecat,asiantv').split(',').filter(Boolean);

const PROBES = [
  { key: 'movie_opp', url: `${BASE}/debug/source/%SRC%?type=movie&id=tmdb:872585&wait=${WAIT}` },
  { key: 'series_bb', url: `${BASE}/debug/source/%SRC%?type=series&id=tmdb:1396:5:1&wait=${WAIT}` },
  { key: 'series_fr', url: `${BASE}/debug/source/%SRC%?type=series&id=tmdb:209867:1:1&wait=${WAIT}` },
];

console.log(`re-sweep: ${LANES.length} lanes, wait=${WAIT}ms, conc=${CONC}`);
const report = {};
let done = 0;

async function probeOne(srcId, p) {
  const url = p.url.replace('%SRC%', srcId);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    const j = await res.json();
    const cards = Array.isArray(j.results) ? j.results : [];
    return {
      count: typeof j.count === 'number' ? j.count : cards.length,
      durationMs: j.durationMs ?? (Date.now() - t0),
      timedOut: !!j.timedOut,
      sample: cards.slice(0, 2).map(c => ({ src: c?.meta?._src || '?', h: c?.meta?.height || null, t: String(c?.meta?.title || '').slice(0, 50) })),
      logTail: (j.logs || []).slice(-4).map(l => String(l).slice(0, 160)),
    };
  } catch (e) {
    return { count: -1, error: String(e?.message || e).slice(0, 110), durationMs: Date.now() - t0 };
  }
}

for (const srcId of LANES) {
  const entry = {};
  for (const p of PROBES) entry[p.key] = await probeOne(srcId, p); // sequential per lane, no lane-parallel to keep CPU sane
  report[srcId] = entry;
  done++;
  const s = Object.entries(entry).map(([k, v]) => `${k}=${v.count}`).join(' ');
  console.log(`[${done}/${LANES.length}] ${srcId}: ${s}`);
}

writeFileSync('/tmp/source_resweep_report.json', JSON.stringify(report, null, 2));
console.log('report -> /tmp/source_resweep_report.json');
