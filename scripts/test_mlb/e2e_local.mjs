// E2E local verification: hit the live local server /stream + /debug/source
// for MovieLinkBD across movie / series / anime titles.
const BASE = 'http://127.0.0.1:7758';

async function jget(url, timeout = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { raw: text.slice(0, 200), status: r.status }; }
}

// Titles: movie (Inception tmdb:27205 — likely absent = honest zero class),
// movie (Kattalan — ON SITE), series GoT S1E1 (site has S1 as 2011 post),
// kdrama Squid Game S1E1 (on site), anime Naruto Shippuden S15E1 (on site).
const cases = [
  ['movie', 'Inception (movie, probably absent)', '/stream/movie/tt1375666.json'],
  ['series', 'GoT S1E1', '/stream/series/tt0944947:1:1.json'],
  ['series', 'Squid Game S1E1', '/stream/series/tt10919420:1:1.json'],
  ['series', 'Naruto Shippuden S15E1', '/stream/series/tmdb:31910:15:1.json'],
];

// isolated source check via /debug/source
async function isolated(type, id) {
  const r = await jget(`${BASE}/debug/source/movielinkbd?type=${type}&id=${encodeURIComponent(id)}`);
  return r;
}

function summarize(label, data) {
  const streams = data?.streams || [];
  console.log(`\n=== ${label}: ${streams.length} streams ===`);
  for (const s of streams.slice(0, 6)) {
    const host = s.url ? new URL(s.url).hostname : s.externalUrl;
    console.log(`  [${s.name}]`);
    console.log(`   host=${host} notWebReady=${s.behaviorHints?.notWebReady} subs=${(s.subtitles || []).length}`);
    console.log(`   title=${(s.title || '').slice(0, 150)}`);
  }
  return streams;
}

console.log('--- ISOLATED source checks (movielinkbd only) ---');
const i1 = await isolated('movie', 'tt10919420'); // squid game as movie? no — use movie below
const iMovie = await isolated('movie', 'tt1375666'); // Inception
console.log('isolated movie Inception:', JSON.stringify(i1).slice(0, 120), '|', JSON.stringify(iMovie).slice(0, 200));

for (const [type, label, path] of cases) {
  const id = path.split('/').pop().replace('.json', '');
  const iso = await isolated(type, id);
  const isoStreams = iso?.streams || iso?.results || [];
  console.log(`\n### isolated ${label}: ${Array.isArray(isoStreams) ? isoStreams.length : JSON.stringify(iso).slice(0, 100)} streams in ${iso?.tookMs || '?'}ms`);
}
