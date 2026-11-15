#!/usr/bin/env node
// Task 572 fleet sweep — production /debug/source probe of all live lanes
// the monitor paints below 100%, plus healthy controls. Class-appropriate
// delivery-proven probes (SourceMonitor rosters). Concurrency 3.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

const MOVIE_PROBES = [
  { id: 'tt15239678', label: 'Dune 2' },
  { id: 'tt1375666', label: 'Inception' },
  { id: 'tt8178634', label: 'RRR' },
  { id: 'tt2119532', label: 'Hacksaw Ridge' },
];
const ANIME_PROBES = [
  { id: 'tmdb:134667:2:2', label: 'Sword S2E2' },
  { id: 'tmdb:127532:2:1', label: 'SoloLv S2E1' },
  { id: 'tmdb:209867:2:1', label: 'Frieren S2E1' },
  { id: 'tmdb:101172:1:1', label: 'SwallowStar S1E1' },
];
const ONEPACE_PROBES = [{ id: 'tmdb:37854:22:3', label: 'OnePace S22E3' }];
const ASIAN_PROBES = [{ id: 'tmdb:93405:1:1', label: 'SquidGame S1E1' }];

const ANIME_ONLY = new Set(['animeflix','anikoto','anikage','2dhive','anidoor','animegg','hianime','animekai','animesdigital','itachi','anikototv','animotvslash','allwish','animesuge','nikastream','anichan','animo','anipm','animecube','gogoanime','anivibe','animelover','animesalt','nekowatch','gotaku','toonworld4all','anisnatch']);

// [laneId, class] — class picks the probe pool. Controls marked with '!'.
const LANES = [
  ['playimdb', 'movie'], ['videasy', 'movie'], ['nexa', 'movie'],
  ['persianstremio', 'movie'], ['anisnatch', 'anime'], ['kinoger', 'movie'],
  ['rivestream', 'movie'], ['desiflix', 'movie'], ['nekowatch', 'anime'],
  ['animecube', 'anime'], ['rogmovies', 'movie'], ['animegg', 'anime'],
  ['atlantic', 'movie'], ['gogoanime', 'anime'], ['animeflix', 'anime'],
  ['katdrama', 'asian'], ['animo', 'anime'], ['animesalt', 'anime'],
  ['onetouchtv', 'movie'], ['anikoto', 'anime'],
  ['!fourkhdhubone', 'movie'], ['!peckle', 'movie'], ['!cinewave', 'movie'],
  ['!dexter', 'movie'], ['!vixsrc', 'movie'], ['antarctica', 'onepace'],
];

function probeFor(cls, i) {
  const pool = cls === 'anime' ? ANIME_PROBES : cls === 'onepace' ? ONEPACE_PROBES : cls === 'asian' ? ASIAN_PROBES : MOVIE_PROBES;
  return pool[i % pool.length];
}

async function probeOne(lane, cls, i) {
  const p = probeFor(cls, i);
  const url = `${BASE}/debug/source/${lane}?type=${cls === 'movie' ? 'movie' : 'series'}&id=${p.id}&wait=6000`;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(80000) });
    const j = await r.json();
    const errs = (j.logs || []).filter(l => /error|fail|404|403|429|timeout|ECONN|block|refus|denied|Invalid|invalid|expire/i.test(l)).slice(0, 3);
    return { lane, probe: p.label, count: j.count, ms: j.durationMs, to: !!j.timedOut, errs };
  } catch (e) {
    return { lane, probe: p.label, count: -1, ms: Date.now() - t0, to: false, errs: [`PROBE FAIL: ${e.message}`] };
  }
}

(async () => {
  const results = [];
  let idx = 0;
  const workers = Array.from({ length: 3 }, async () => {
    while (idx < LANES.length) {
      const [lane, cls] = LANES[idx];
      const my = idx++;
      const r = await probeOne(lane.replace('!', ''), cls, my);
      r.control = lane.startsWith('!');
      results.push(r);
      console.log(`${r.control ? '[ctl]' : '    '} ${r.lane.padEnd(16)} ${r.probe.padEnd(16)} count=${String(r.count).padStart(3)} ms=${String(r.ms).padStart(6)}${r.to ? ' TIMEOUT' : ''}`);
      if (r.count === 0 || r.count < 0) r.errs.forEach(e => console.log(`         · ${e.slice(0, 200)}`));
    }
  });
  await Promise.all(workers);
  console.log('\n=== SUMMARY (down first) ===');
  results.sort((a, b) => a.count - b.count);
  results.forEach(r => console.log(`${String(r.count).padStart(3)}  ${r.lane.padEnd(16)} (${r.probe}) ${r.to ? 'TIMEOUT' : `${r.ms}ms`}`));
  const dead = results.filter(r => r.count <= 0 && !r.control);
  console.log(`\ndead/flaky lanes: ${dead.map(r => r.lane).join(', ') || 'NONE'}`);
})();
