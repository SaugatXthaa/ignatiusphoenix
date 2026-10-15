// Task 285 PHASE 3 — series-type sweep + remaining-source API mining
// A. playimdb api.php SERIES payloads (episode-level file_names — never measured)
// B. remaining sources: raw upstream dumps (imdbplay legacy api, moviebox chain,
//    castle provider, rivestream provider, peckle showbox chain, quick JSON APIs)
// No product change — measurement only.
// Run: node scripts/task285c_api_mine.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { ts: new Date().toISOString(), probes: {} };
const SHORT = (v, n = 110) => String(v).slice(0, n);

// Fields buildStreamResults SURFACES from provider stream objects — anything
// outside this set on a raw stream is a discarded-metadata candidate.
const SURFACED = new Set(['url', 'title', 'name', 'quality', 'size', 'headers', 'subtitles', 'audioTracks', 'releaseName', 'directPreferred', 'format']);

function summarizePayload(data, depth = 0) {
  if (depth > 3) return '…';
  if (Array.isArray(data)) {
    return { __arrayLen: data.length, __entryKeys: data[0] && typeof data[0] === 'object' ? Object.keys(data[0]) : typeof data[0], __first: data[0] && typeof data[0] === 'object' ? summarizePayload(data[0], depth + 1) : SHORT(data[0]) };
  }
  if (data && typeof data === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(data)) {
      if (v == null) { o[k] = null; continue; }
      if (Array.isArray(v)) o[k] = summarizePayload(v, depth + 1);
      else if (typeof v === 'object') o[k] = summarizePayload(v, depth + 1);
      else o[k] = SHORT(v);
    }
    return o;
  }
  return SHORT(data);
}

function inventoryStreams(tag, streams) {
  if (!Array.isArray(streams) || streams.length === 0) return { tag, count: Array.isArray(streams) ? 0 : 'non-array' };
  const keyset = {};
  const discarded = {};
  for (const s of streams) {
    if (!s || typeof s !== 'object') continue;
    for (const k of Object.keys(s)) {
      keyset[k] = (keyset[k] || 0) + 1;
      if (!SURFACED.has(k)) discarded[k] = (discarded[k] || 0) + 1;
    }
  }
  const sample = streams.slice(0, 4).map(s => {
    const d = {};
    for (const [k, v] of Object.entries(s || {})) {
      if (k === 'url') d.url = SHORT(v, 70);
      else if (k === 'subtitles' && Array.isArray(v)) d.subtitles = { n: v.length, first: v[0] ? { id: v[0].id, lang: v[0].lang || v[0].language, url: SHORT(v[0].url || '', 50) } : null };
      else if (typeof v === 'object' && v != null) d[k] = summarizePayload(v, 1);
      else d[k] = SHORT(v);
    }
    return d;
  });
  return { tag, count: streams.length, keyset, discardedKeys: Object.keys(discarded), sample };
}

async function getJson(url, headers, timeoutMs = 20000) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    const text = await r.text();
    try { return { status: r.status, json: JSON.parse(text) }; }
    catch { return { status: r.status, body: SHORT(text, 300) }; }
  } catch (e) { return { error: SHORT(e?.message || e, 120) }; }
}

async function providerCall(tag, modPath, fnName, args, timeoutMs = 55000) {
  try {
    const mod = require_(modPath);
    const fn = mod[fnName];
    if (typeof fn !== 'function') { out.probes[tag] = { error: `no ${fnName} export` }; return; }
    const streams = await Promise.race([
      fn(...args),
      new Promise(r => setTimeout(() => r('TIMEOUT'), timeoutMs)),
    ]);
    out.probes[tag] = streams === 'TIMEOUT' ? { error: 'timeout' } : inventoryStreams(tag, streams);
  } catch (e) { out.probes[tag] = { error: SHORT(e?.message || e, 200) }; }
}

// ═══ A. playimdb api.php SERIES sweep (episode-level file_names) ═══
const PM_HEADERS = {
  Origin: 'https://nextgencloudfabric.com',
  Referer: 'https://nextgencloudfabric.com/',
  'User-Agent': UA,
};
const SERIES = [
  { name: 'OnePiece', tmdb: '37854', s: 1, e: 1 },
  { name: 'BreakingBad', tmdb: '1396', s: 1, e: 1 },
  { name: 'AttackOnTitan', tmdb: '1429', s: 1, e: 1 },
];
for (const c of SERIES) {
  out.probes[`playimdb_tv_${c.name}_s${c.s}e${c.e}`] = await getJson(
    `https://streamdata.vaplayer.ru/api.php?tmdb=${c.tmdb}&type=tv&s=${c.s}&e=${c.e}`, PM_HEADERS, 20000);
}
// behavior probe: tv WITHOUT s/e (does the API default, error, or return a list?)
out.probes.playimdb_tv_no_se_BreakingBad = await getJson(
  `https://streamdata.vaplayer.ru/api.php?tmdb=1396&type=tv`, PM_HEADERS, 20000);

// ═══ B1. imdbplay legacy api (same api.php family — file_name + default_subs?) ═══
out.probes.imdbplay_legacy_movie_Inception = await getJson(
  `https://data.vidsrcme.ru/api.php?type=movie&imdb=tt1375666&stream_urls`,
  { Referer: 'https://vidsrc.to/', 'User-Agent': UA }, 15000);
out.probes.imdbplay_legacy_sh_Inception = await getJson(
  `https://data.vidsrc.sh/api.php?type=movie&imdb=tt1375666&stream_urls`,
  { Referer: 'https://vidsrc.to/', 'User-Agent': UA }, 15000);
out.probes.imdbplay_legacy_tv_BreakingBad = await getJson(
  `https://data.vidsrc.sh/api.php?type=tv&imdb=tt0903747&season=1&episode=1&stream_urls`,
  { Referer: 'https://vidsrc.to/', 'User-Agent': UA }, 15000);

// ═══ B2. moviebox full chain (JWT → search → play) — unmeasured play fields ═══
async function movieboxChain(label, query, se, ep) {
  try {
    const { gotScraping } = await import('got-scraping');
    const jwtRes = await gotScraping({
      url: `${APIB}/subject/search-suggest`, method: 'POST', headers: {
        'Content-Type': 'application/json', Referer: 'https://movie-box.co/', 'User-Agent': UA,
        'X-Client-Info': '{"timezone":"UTC"}', 'X-Request-Lang': 'en',
      }, body: JSON.stringify({}), responseType: 'json', timeout: { request: 15000 },
    });
    const jwt = jwtRes.headers['x-user'] || '';
    if (!jwt) { out.probes[label] = { error: `no x-user jwt (status ${jwtRes.statusCode})` }; return; }
    const searchRes = await gotScraping({
      url: `${APIB}/subject/search`, method: 'POST', headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`,
        Referer: 'https://movie-box.co/', 'User-Agent': UA,
        'X-Client-Info': '{"timezone":"UTC"}', 'X-Request-Lang': 'en',
      }, body: JSON.stringify({ keyword: query, page: 1 }), responseType: 'json', timeout: { request: 15000 },
    });
    const list = searchRes.body?.data?.list || searchRes.body?.data || [];
    const first = Array.isArray(list) ? list[0] : null;
    if (!first) { out.probes[label] = { error: 'search empty', searchShape: summarizePayload(searchRes.body) }; return; }
    const playUrl = `${APIB}/subject/play?subjectId=${first.subjectId}&se=${se}&ep=${ep}&detailPath=${encodeURIComponent(first.detailPath || '')}&streamSignType=1`;
    const playRes = await gotScraping({
      url: playUrl, method: 'GET', headers: {
        Authorization: `Bearer ${jwt}`, Referer: `https://movie-box.co/movies/${first.detailPath || ''}`,
        'User-Agent': UA, 'X-Client-Info': '{"timezone":"UTC"}', 'X-Request-Lang': 'en',
      }, responseType: 'json', timeout: { request: 20000 },
    });
    const streams = playRes.body?.data?.streams;
    out.probes[label] = {
      searchHit: { subjectId: first.subjectId, title: first.title, detailPath: first.detailPath },
      playStatus: playRes.statusCode,
      playTopKeys: playRes.body?.data ? Object.keys(playRes.body.data) : Object.keys(playRes.body || {}),
      streams: inventoryStreams('moviebox', Array.isArray(streams) ? streams : []),
    };
  } catch (e) { out.probes[label] = { error: SHORT(e?.message || e, 200) }; }
}
const APIB = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
await movieboxChain('moviebox_movie_Inception', 'Inception', 1, 0);
await movieboxChain('moviebox_tv_BreakingBad_s1e1', 'Breaking Bad', 1, 1);

// ═══ B3. castle provider field dump ═══
await providerCall('castle_provider_Inception',
  path.join(__dirname, '..', 'src', 'nuvio', 'castle.cjs'), 'getStreams',
  [{ title: 'Inception', year: 2010 }, 'movie', null, null], 45000);

// ═══ B4. rivestream provider field dump ═══
await providerCall('rivestream_provider_Inception',
  path.join(__dirname, '..', 'src', 'nuvio', 'rivestream.cjs'), 'getStreams',
  ['27205', 'movie', null, null], 50000);

// ═══ B5. peckle showbox mapping + share-link raw ═══
out.probes.peckle_map_Inception = await getJson(
  `https://id-mapping-api-showbox-proxy.hf.space/api/media?tmdbId=27205&type=movie`,
  { 'User-Agent': UA, accept: 'application/json' }, 20000);

// ═══ B6. quick JSON APIs of internal anime-ish sources ═══
out.probes.anibd_search_OnePiece = await getJson(
  `https://eng.animeapps.top/api/search?q=${encodeURIComponent('One Piece')}`,
  { 'User-Agent': UA, accept: 'application/json', Referer: 'https://anibd.app/' }, 15000);
out.probes.anipm_search_OnePiece = await getJson(
  `https://ani.pm/api/anime/search?q=${encodeURIComponent('One Piece')}`,
  { 'User-Agent': UA, accept: 'application/json', Referer: 'https://ani.pm/' }, 15000);
out.probes.animo_api_OnePiece = await getJson(
  `https://api.kryzox.xyz/anime/search?q=${encodeURIComponent('One Piece')}`,
  { 'User-Agent': UA, accept: 'application/json' }, 15000);
out.probes.animegg_kitsu_OnePiece = await getJson(
  `https://kitsu.app/api/edge/anime?filter[text]=${encodeURIComponent('One Piece')}&page[limit]=2`,
  { 'User-Agent': UA, accept: 'application/vnd.api+json' }, 15000);

const resultsPath = path.join(__dirname, 'task285c_api_mine_results.json');
fs.writeFileSync(resultsPath, JSON.stringify(out, null, 1));
console.log(`saved ${resultsPath}`);
for (const [k, v] of Object.entries(out.probes)) {
  console.log(`\n=== ${k} ===`);
  console.log(JSON.stringify(summarizePayload(v), null, 1).slice(0, 2200));
}
