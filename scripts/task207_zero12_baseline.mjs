#!/usr/bin/env node
// Task 207 — baseline probe of the 12 zero-scrapers identified by Task 206:
//   anichan, animesdigital, cineby, cinefreak, hdhub4uv2, movielinkbd,
//   moviesdrivev2, multishows, nikastream, vegamovies2, videasy, videasyto
// Runs each through /debug/source/:id (handleInternal, cache-bypassed) on
// LOCAL (:7161) and PROD, capturing count + duration + tail of scraper logs
// so each repair can target the real failure class (rot / CF / upstream down).
// Usage: node scripts/task207_zero12_baseline.mjs [local|prod|both]

const TARGETS = [
  'anichan', 'animesdigital', 'cineby', 'cinefreak', 'hdhub4uv2',
  'movielinkbd', 'moviesdrivev2', 'multishows', 'nikastream',
  'vegamovies2', 'videasy', 'videasyto',
];
const MOVIE_ID = 'tt1375666';      // Inception
const SERIES_ID = 'tt0903747:1:1'; // Breaking Bad S1E1
const ANIME_ID = 'tt22248376:1:1'; // Frieren S1E1

const bases = [];
const arg = process.argv[2] || 'both';
if (arg === 'local' || arg === 'both') bases.push(['local', 'http://127.0.0.1:7161']);
if (arg === 'prod' || arg === 'both') bases.push(['prod', 'https://ignatiusphoenix-r82q.onrender.com']);

const out = {};
for (const [label, BASE] of bases) {
  const srcMeta = await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(30000) }).then(r => r.json());
  const meta = new Map();
  for (const s of (srcMeta.sources || srcMeta)) meta.set(s.id || s.sourceId, s);

  console.log(`\n===== ${label} (${BASE}) =====`);
  out[label] = {};
  const queue = [];
  for (const sid of TARGETS) {
    const s = meta.get(sid);
    if (!s) { console.log(`${sid}: NOT REGISTERED`); out[label][sid] = { error: 'not registered' }; continue; }
    const types = s.contentTypes || ['movie', 'series'];
    const animeOnly = !!s.animeOnly;
    if (animeOnly) queue.push([sid, 'series', ANIME_ID, 'anime']);
    else {
      if (types.includes('movie')) queue.push([sid, 'movie', MOVIE_ID, 'movie']);
      if (types.includes('series')) queue.push([sid, 'series', SERIES_ID, 'series']);
      if (!queue.some(q => q[0] === sid)) queue.push([sid, 'movie', MOVIE_ID, 'fallback']);
    }
  }

  // concurrency 2
  let idx = 0;
  async function worker() {
    while (idx < queue.length) {
      const [sid, type, id, tag] = queue[idx++];
      const t0 = Date.now();
      let r;
      try {
        r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${id}`, { signal: AbortSignal.timeout(60000) }).then(x => x.json());
      } catch (e) {
        out[label][`${sid}:${tag}`] = { error: e.message };
        console.log(`${sid} [${tag}] FETCH-FAIL ${e.message}`);
        continue;
      }
      const dt = Date.now() - t0;
      const count = r.count ?? (r.results ? r.results.length : 0);
      const first = (r.results && r.results[0] && (r.results[0].url || r.results[0].externalUrl)) || '';
      const shape = !first ? 'none'
        : /\/(proxy|range-proxy|reanime-proxy|subfix)/.test(first) ? 'selfhost'
        : /\.m3u8|\/hls|playlist/.test(first) ? 'hls'
        : /\.mp4|\.mkv|\.avi/.test(first) ? 'file' : 'other';
      const logs = (r.logs || []).slice(-8);
      out[label][`${sid}:${tag}`] = { count, durationMs: r.durationMs ?? dt, shape, firstUrl: String(first).slice(0, 120), logs };
      console.log(`${sid} [${tag}] count=${count} @${((r.durationMs ?? dt) / 1000).toFixed(1)}s shape=${shape}${r.timedOut ? ' TIMEOUT' : ''}`);
      if (count === 0) for (const l of logs) console.log(`   | ${l}`);
    }
  }
  await Promise.all([worker(), worker()]);
}

const fs = await import('fs');
fs.writeFileSync('scripts/task207_zero12_baseline.json', JSON.stringify(out, null, 2));
console.log('\nwritten: scripts/task207_zero12_baseline.json');
