#!/usr/bin/env node
// Task 515 — raw meta census on production /debug/source for the owner's two
// titles (Moana 2026 tmdb / Spider-Noir tmdb) across the sources their
// screenshots show (fourkhdhubone, cinewave, katdrama). Measures which meta
// fields the enrich pipeline actually stamped on the wire.

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const FIELDS = ['releaseName', 'filename', 'audioCodec', 'audioChannels', 'hdr', 'codec', 'specialTags', 'badgeList', 'streamingPlatform', 'releaseGroup', 'title', 'sourceType', 'bytes'];

const slate = [
  ['moana', 'movie', 'tmdb:1087192'],      // Moana (2026 live-action) — tmdb id resolved from imdb tt27419466 below if this misses
  ['noir', 'series', 'tmdb:250604:1:1'],   // placeholder — resolved via /find below
];

// Resolve tmdb ids from the imdb ids first (no guessing): production /debug/source takes tmdb ids.
async function tmdbFromImdb(imdb, type) {
  const u = `${PROD}/debug/source/fourkhdhubone?type=${type}&id=${encodeURIComponent(imdb)}&wait=14000`;
  const r = await fetch(u, { signal: AbortSignal.timeout(60000) }).catch(() => null);
  return r && r.status;
}

async function probe(id, type, tid) {
  const u = `${PROD}/debug/source/${id}?type=${type}&id=${encodeURIComponent(tid)}&wait=14000`;
  const t0 = Date.now();
  const r = await fetch(u, { signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => null);
  const results = Array.isArray(j?.results) ? j.results : [];
  console.log(`\n===== ${id} ${type} ${tid} -> ${results.length} raw cards in ${((Date.now() - t0) / 1000).toFixed(1)}s =====`);
  const stats = {};
  for (const it of results) {
    const meta = it?.meta || {};
    for (const f of FIELDS) {
      stats[f] = stats[f] || { yes: 0, no: 0, sample: '' };
      const v = meta[f];
      const present = v !== undefined && v !== null && !(Array.isArray(v) && !v.length) && v !== '';
      if (present) { stats[f].yes++; if (!stats[f].sample) stats[f].sample = String(Array.isArray(v) ? v.join('|') : v).slice(0, 110); }
      else stats[f].no++;
    }
  }
  for (const [f, s] of Object.entries(stats)) console.log(`  ${f.padEnd(18)} present=${String(s.yes).padEnd(4)} absent=${String(s.no).padEnd(4)} sample: ${s.sample}`);
  // print first 2 raw metas fully
  for (const it of results.slice(0, 2)) {
    console.log('  RAW META:', JSON.stringify(it?.meta || {}).slice(0, 800));
  }
  return results;
}

// First resolve the tmdb ids for the owner's imdb ids by asking TMDB via the addon's own /find path:
// simplest reliable route: probe fourkhdhubone with the imdb id directly — the source layer accepts imdb ids too (getTmdbId converts).
for (const [label, type, imdb] of [['moana', 'movie', 'tt27419466'], ['noir', 'series', 'tt30460310:1:1']]) {
  await probe('fourkhdhubone', type, imdb).catch((e) => console.log(`${label} fourkhdhubone FAILED: ${e.message}`));
  await probe('cinewave', type, imdb).catch((e) => console.log(`${label} cinewave FAILED: ${e.message}`));
  await probe('katdrama', type, imdb).catch((e) => console.log(`${label} katdrama FAILED: ${e.message}`));
}
console.log('\ncensus done');
