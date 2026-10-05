#!/usr/bin/env node
// Task 147: full 70-source end-to-end audit.
// Pass A: per-source handleInternal via /debug/source (bypasses cache+resolver)
// Pass B: full /stream rounds with per-source attribution (resolver wiring check)
// Usage: node scripts/task147_full_audit.mjs <passA|passB> [base]

const BASE = process.argv[3] || 'http://127.0.0.1:7167';
const MODE = process.argv[2] || 'passA';

const SUBJECTS = {
  inception: { type: 'movie', id: 'tt1375666', label: 'Inception(movie)' },
  yourname: { type: 'movie', id: 'tt5311514', label: 'YourName(anime-movie)' },
  frieren: { type: 'series', id: 'tt22248376:1:1', label: 'Frieren S1E1(anime-series)' },
  breakingbad: { type: 'series', id: 'tt0903747:1:1', label: 'BreakingBad S1E1' },
};

// 70 sources with contentTypes (from createSources())
const SOURCES = [
  // (['4khdhub','mv,sr'] REMOVED Task 185 — duplicate of fourkhdhubone, which is probed below)
  ['cinefreak','mv,sr'],['moviebox','mv,sr'],['cinewave','mv,sr'],
  ['watchseries','mv,sr'],['necro','mv,sr'],['vidsrcsbs','mv,sr'],['vidlink2','mv,sr'],
  ['vidking','mv,sr'],['vidfast','mv,sr'],['vegamovies','mv,sr'],['primeshows','mv,sr'],
  ['animeflix','mv,sr'],['verhdlink','mv'],['acermovies','mv'],['streamxtv','mv,sr'],
  ['anikoto','mv,sr'],['anikage','mv,sr'],['animo','mv,sr'],['anibd','mv,sr'],
  ['2dhive','mv,sr'],['anidoor','mv,sr'],['pantyflix','mv,sr'],['animegg','mv,sr'],
  ['peckle','mv,sr'],['hianime','mv,sr'],['animekai','mv,sr'],['cineby','mv,sr'],
  ['hindmoviez','mv,sr'],['playimdb','mv,sr'],['movieblast','mv,sr'],['zxcstream','mv,sr'],
  ['animezey','sr'],['uhdmovies','mv'],['videasy','mv,sr'],['anikototv','sr'],
  ['animesdigital','sr'],['itachi','mv,sr'],['imdbplay','mv,sr'],['raflix','mv,sr'],
  ['hindmovie','mv,sr'],['rivestream','mv,sr'],['reanime','mv,sr'],['desiflix','mv,sr'],
  ['persianstremio','mv,sr'],['anichan','mv,sr'],['animesuge','mv,sr'],['animotvslash','mv,sr'],
  ['bollyflix','mv,sr'],['fourkhdhubone','mv,sr'],['framextv','mv,sr'],['cinejoyaio','mv,sr'],
  ['nikastream','mv,sr'],['cinebyrocks','mv,sr'],['stellar','mv,sr'],['hdhub4uv2','mv,sr'],
  ['movieshuntv2','mv,sr'],['moviesdrivev2','mv,sr'],['vegamovies2','mv,sr'],['cinehdplus','sr'],
  ['vidzee','mv,sr'],['vixsrc','mv,sr'],['allwish','mv,sr'],['videasyto','mv,sr'],
  ['atlantic','mv,sr'],['movielinkbd','mv,sr'],['castle','mv,sr'],['nxsha','mv,sr'],
  ['anisnatch','mv,sr'],['devideosrc','mv,sr'],
];

const ANIME_IDS = new Set(['anikoto','anikage','animo','anibd','2dhive','anidoor','pantyflix','animegg','hianime','animekai','animezey','anikototv','animesdigital','itachi','reanime','anichan','animesuge','animotvslash','allwish','nikastream','framextv','anisnatch','streamxtv','animeflix']);
const REGIONAL = new Set(['vegamovies','hindmoviez','hindmovie','bollyflix','desiflix','persianstremio','movielinkbd','movieshuntv2','moviesdrivev2','vegamovies2','hdhub4uv2','uhdmovies','cinefreak','acermovies','verhdlink','cinehdplus','devideosrc']);

function subjectsFor(id, kinds) {
  const out = [];
  if (kinds.includes('mv')) {
    out.push(ANIME_IDS.has(id) ? SUBJECTS.yourname : SUBJECTS.inception);
  }
  if (kinds.includes('sr')) {
    out.push(ANIME_IDS.has(id) ? SUBJECTS.frieren : SUBJECTS.breakingbad);
  }
  return out;
}

async function debugSource(sid, sub) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${sid}?type=${sub.type}&id=${sub.id}`, { signal: AbortSignal.timeout(55000) });
    const j = await r.json();
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const verdict = j.timedOut ? 'TIMEOUT' : (j.error ? 'ERROR' : (j.count > 0 ? 'OK' : 'ZERO'));
    return { sid, sub: sub.label, verdict, count: j.count || 0, dt, error: j.error ? String(j.error).slice(0, 140) : '', logs: (j.logs || []).slice(0, 4) };
  } catch (e) {
    return { sid, sub: sub.label, verdict: 'FETCH-FAIL', count: 0, dt: ((Date.now() - t0) / 1000).toFixed(1), error: String(e?.message || e).slice(0, 140), logs: [] };
  }
}

async function runPassA() {
  const jobs = [];
  for (const [sid, kinds] of SOURCES) {
    for (const sub of subjectsFor(sid, kinds.split(','))) jobs.push({ sid, sub });
  }
  console.error(`Pass A: ${jobs.length} probe jobs across ${SOURCES.length} sources`);
  const results = [];
  const QUEUE = [...jobs];
  let done = 0;
  async function worker() {
    while (QUEUE.length) {
      const job = QUEUE.shift();
      const r = await debugSource(job.sid, job.sub);
      results.push(r);
      done++;
      const mark = r.verdict === 'OK' ? '+' : '!';
      console.error(`[${String(done).padStart(3)}/${jobs.length}] ${mark} ${r.sid.padEnd(15)} ${r.verdict.padEnd(10)} n=${String(r.count).padStart(3)} ${r.dt}s ${r.sub} ${r.error}`);
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  // summary
  const bySource = new Map();
  for (const r of results) {
    if (!bySource.has(r.sid)) bySource.set(r.sid, []);
    bySource.get(r.sid).push(r);
  }
  console.log('\n=== PASS A SUMMARY (handleInternal, cache bypassed) ===');
  const healthy = [], partial = [], dead = [];
  for (const [sid, rs] of bySource) {
    const ok = rs.filter(r => r.verdict === 'OK');
    if (ok.length === rs.length) healthy.push(sid);
    else if (ok.length > 0) partial.push(sid);
    else dead.push(sid);
  }
  console.log(`HEALTHY (${healthy.length}): ${healthy.join(', ')}`);
  console.log(`PARTIAL (${partial.length}): ${partial.join(', ')}`);
  console.log(`DEAD (${dead.length}): ${dead.join(', ')}`);
  console.log('\n=== DETAILS: non-healthy ===');
  for (const [sid, rs] of bySource) {
    if (rs.every(r => r.verdict === 'OK')) continue;
    for (const r of rs) {
      console.log(`\n## ${r.sid} [${r.sub}] ${r.verdict} n=${r.count} ${r.dt}s ${r.error}`);
      for (const l of r.logs) console.log(`   log: ${l.slice(0, 160)}`);
    }
  }
  require('fs').writeFileSync('/tmp/t147_passA.json', JSON.stringify(results, null, 1));
}

async function runPassB() {
  for (const [key, sub] of Object.entries({ movie: SUBJECTS.inception, series: SUBJECTS.frieren })) {
    const t0 = Date.now();
    const r = await fetch(`${BASE}/stream/${sub.type}/${sub.id}.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(300000) });
    const j = await r.json();
    const streams = j.streams || [];
    console.log(`\n=== PASS B ${key} ${sub.id}: ${streams.length} cards in ${((Date.now() - t0) / 1000).toFixed(0)}s ===`);
    // attribute by source label (longest match first)
    const labels = [
      ['VegaMovies Direct', 'vegamovies2'], ['4KHDHub.one', 'fourkhdhubone'], ['Videasy.to', 'videasyto'],
      ['VegaMovies', 'vegamovies'], ['HDHub4u', 'hdhub4uv2'], ['MoviesHunt', 'movieshuntv2'],
      ['MoviesDrive', 'moviesdrivev2'], ['AniMoTV', 'animotvslash'], ['2Peckle', 'peckle'],
      ['CinebyRocks', 'cinebyrocks'], ['CineHDPlus', 'cinehdplus'], ['VidSrcSbs', 'vidsrcsbs'],
      ['MovieLinkBD', 'movielinkbd'], ['PersianStremio', 'persianstremio'], ['AnimesDigital', 'animesdigital'],
      ['AniKotoTV', 'anikototv'], ['AnimeZeY', 'animezey'], ['AnimeKai', 'animekai'],
      ['AnimeGG', 'animegg'], ['AnimeFlix', 'animeflix'], ['AnimeSuge', 'animesuge'],
      ['4KHDHub', '4khdhub'], ['CineFreak', 'cinefreak'], ['MovieBox', 'moviebox'],
      ['CineWave', 'cinewave'], ['WatchSeries', 'watchseries'], ['Necro', 'necro'],
      ['VidLink', 'vidlink2'], ['VidKing', 'vidking'], ['VidFast', 'vidfast'],
      ['PrimeShows', 'primeshows'], ['VerHdLink', 'verhdlink'], ['AcerMovies', 'acermovies'],
      ['StreamXTV', 'streamxtv'], ['Anikoto', 'anikoto'], ['AniKage', 'anikage'],
      ['Animo', 'animo'], ['AniBD', 'anibd'], ['2Dhive', '2dhive'], ['AniDoor', 'anidoor'],
      ['Pantyflix', 'pantyflix'], ['HiAnime', 'hianime'], ['Cineby', 'cineby'],
      ['PlayIMDb', 'playimdb'], ['MovieBlast', 'movieblast'], ['ZXCStream', 'zxcstream'],
      ['UHDMovies', 'uhdmovies'], ['VidEasy', 'videasy'], ['Itachi', 'itachi'],
      ['IMDBPlay', 'imdbplay'], ['Raflix', 'raflix'], ['HindMoviez', 'hindmoviez'],
      ['HindMovie', 'hindmovie'], ['RiveStream', 'rivestream'], ['ReAnime', 'reanime'],
      ['DesiFlix', 'desiflix'], ['AniChan', 'anichan'], ['BollyFlix', 'bollyflix'],
      ['FrameX', 'framextv'], ['CineJoy', 'cinejoyaio'], ['NikaStream', 'nikastream'],
      ['Stellar', 'stellar'], ['VidZee', 'vidzee'], ['VixSrc', 'vixsrc'],
      ['AllWish', 'allwish'], ['Atlantic', 'atlantic'], ['Castle', 'castle'],
      ['NxSHA', 'nxsha'], ['AniSnatch', 'anisnatch'], ['DeVideoSRC', 'devideosrc'],
      ['Peckle', 'peckle'],
    ];
    // Task 147: cards now carry `_src` (exact sourceId) — attribution is no
    // longer title-guessing. Fall back to label match for pre-_src payloads.
    const bySource = new Map();
    const unattributed = [];
    for (const s of streams) {
      let sid = s._src || null;
      if (!sid) {
        const text = `${s.name || ''}\n${s.title || ''}`;
        for (const [label, id] of labels) {
          if (text.toLowerCase().includes(label.toLowerCase())) { sid = id; break; }
        }
      }
      if (!sid) { unattributed.push((s.title || s.name || '').split('\n')[0].slice(0, 60)); continue; }
      if (!bySource.has(sid)) bySource.set(sid, 0);
      bySource.set(sid, bySource.get(sid) + 1);
    }
    const rows = [...bySource.entries()].sort((a, b) => b[1] - a[1]);
    for (const [sid, n] of rows) console.log(`  ${sid.padEnd(15)} ${n}`);
    console.log(`  SOURCES PRESENT: ${rows.length}/70`);
    console.log(`  UNATTRIBUTED: ${unattributed.length}`);
    for (const u of unattributed.slice(0, 10)) console.log(`    ? ${u}`);
    // silent-absent list
    const present = new Set(rows.map(r => r[0]));
    const absent = SOURCES.filter(([sid, kinds]) => {
      if (key === 'movie' && !kinds.includes('mv')) return false;
      if (key === 'series' && !kinds.includes('sr')) return false;
      return !present.has(sid);
    }).map(([sid]) => sid);
    console.log(`  ABSENT (expected-eligible but 0 cards): ${absent.join(', ') || 'NONE'}`);
  }
}

if (MODE === 'passA') await runPassA();
else await runPassB();
