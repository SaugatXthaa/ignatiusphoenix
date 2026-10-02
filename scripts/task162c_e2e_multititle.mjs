// Task 162c: strict E2E verification of framextv / verhdlink / movielinkbd
// Methodology fix vs task161: real /stream/{type}/{id}.json (the exact path Stremio hits),
// MULTIPLE titles per source, spaced sequentially, long timeout, full log capture.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';

const MOVIES = [
  ['tt1375666', 'Inception'],
  ['tt0111161', 'Shawshank Redemption'],
  ['tt0468569', 'The Dark Knight'],
  ['tt0133093', 'The Matrix'],
];

// which sources map to which probe titles — movies for framextv/verhdlink/movielinkbd
const SOURCES = (process.argv[2] || 'framextv,verhdlink,movielinkbd').split(',');
const idsPerSource = parseInt(process.argv[3] || '3', 10);

const pickTitles = {
  framextv: MOVIES.slice(0, idsPerSource),
  verhdlink: MOVIES.slice(0, idsPerSource),
  movielinkbd: MOVIES.slice(0, idsPerSource),
};

async function streamProbe(type, id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${PROD}/stream/${type}/${id}.json`, {
      signal: AbortSignal.timeout(110000),
      headers: { Accept: 'application/json' },
    });
    const j = await res.json().catch(() => null);
    const streams = j?.streams || [];
    const dur = ((Date.now() - t0) / 1000).toFixed(1);
    // summarize stream titles grouped by source
    const bySrc = {};
    for (const s of streams) {
      const m = (s.title || s.description || '').toString();
      const key = (s.title || '').match(/\[([^\]]+)\]/)?.[1] || s.name || 'unknown';
      bySrc[key] = (bySrc[key] || 0) + 1;
    }
    return { status: res.status, count: streams.length, dur, bySrc, streams };
  } catch (e) {
    return { status: 'ERR', error: e.message?.slice(0, 80), dur: ((Date.now() - t0) / 1000).toFixed(1) };
  }
}

for (const src of SOURCES) {
  const titles = pickTitles[src] || MOVIES.slice(0, idsPerSource);
  console.log(`\n########## ${src.toUpperCase()} ##########`);
  for (const [id, name] of titles) {
    const r = await streamProbe('movie', id);
    const hits = {};
    if (r.streams) {
      for (const s of r.streams) {
        const t = (s.title || s.name || '').toString();
        const srcKey = t.match(/\[([A-Za-z0-9 ._-]+)\]/)?.[1] || '?';
        if (srcKey.toLowerCase().includes(src.slice(0, 5).toLowerCase()) || srcKey.toLowerCase().includes(src.toLowerCase())) {
          hits[srcKey] = (hits[srcKey] || 0) + 1;
        }
      }
    }
    console.log(`  ${name} (${id}): HTTP ${r.status} | total=${r.count} | ${r.dur}s | this-source=${JSON.stringify(hits)} | err=${r.error || '-'}`);
    // print the actual stream titles from this source (max 3)
    if (r.streams) {
      const mine = r.streams.filter(s => (s.title || '').toLowerCase().includes(src.toLowerCase().slice(0, 5)) || (s.title || '').includes(src));
      for (const s of mine.slice(0, 3)) console.log(`     → ${(s.title || '').slice(0, 110)} | url: ${(s.url || s.infoHash || '').toString().slice(0, 70)}`);
    }
    await new Promise(r2 => setTimeout(r2, 4000)); // spacing to avoid rate false-zeros
  }
}
