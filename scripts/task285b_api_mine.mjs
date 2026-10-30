// Task 285b — per-source upstream API mining probe (string-only class + others)
// Fetches each upstream's RAW payload and dumps every field it exposes so we
// can map "what upstream has" vs "what our cards surface". No product change.
// Run: node scripts/task285b_api_mine.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CASES = [
  { name: 'Inception', tmdb: '27205', imdb: 'tt1375666', year: '2010', title: 'Inception' },
  { name: 'Mutiny', tmdb: '1288445', imdb: 'tt32338669', year: '2026', title: 'Mutiny' },
];
const out = { ts: new Date().toISOString(), probes: {} };
const SHORT = (v, n = 90) => String(v).slice(0, n);

function summarizePayload(data, depth = 0) {
  if (depth > 2) return '…';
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

async function getJson(url, headers, timeoutMs = 20000) {
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    const text = await r.text();
    try { return { status: r.status, json: JSON.parse(text) }; }
    catch { return { status: r.status, body: SHORT(text, 300) }; }
  } catch (e) { return { error: SHORT(e?.message || e, 120) }; }
}

async function rangeProbe(url, headers = {}, timeoutMs = 8000) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-0', ...headers }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    try { r.body?.cancel?.(); } catch {}
    return {
      status: r.status,
      contentType: SHORT(r.headers.get('content-type') || '', 50),
      contentLength: r.headers.get('content-length'),
      contentRange: r.headers.get('content-range'),
      acceptRanges: r.headers.get('accept-ranges'),
    };
  } catch (e) { return { error: SHORT(e?.message || e, 100) }; }
}

// ── 1+2. filmu pool: videasy scrape + singularity (videasy, videasyto, cineby, cinebyrocks) ──
const SHOWBOX_KEY = 'c2bee5b74986ab27aa92f3056f1b1732775e7b12022cab6b5267ad26bc9f65f1';
for (const c of CASES) {
  out.probes[`videasy_scrape_${c.name}`] = await getJson(
    `https://showbox.filmu.in/scrape/Videasy/movie/${c.imdb}?tmdbId=${c.tmdb}&title=${encodeURIComponent(c.title)}&year=${c.year}`,
    { 'user-agent': UA, accept: 'application/json', 'x-api-key': SHOWBOX_KEY, Referer: 'https://embed.filmu.in/' }, 25000);
  out.probes[`singularity_${c.name}`] = await getJson(
    `https://embed.filmu.in/api/singularity-movie?id=${c.tmdb}`,
    { 'user-agent': UA, accept: 'application/json', Referer: 'https://embed.filmu.in/', Origin: 'https://embed.filmu.in' }, 20000);
}

// ── 3. playimdb API (obfuscated provider only reads file_name/stream_urls/default_subs) ──
for (const c of CASES) {
  out.probes[`playimdb_${c.name}`] = await getJson(
    `https://streamdata.vaplayer.ru/api.php?tmdb=${c.tmdb}&type=movie`,
    { Origin: 'https://nextgencloudfabric.com', Referer: 'https://nextgencloudfabric.com/', 'User-Agent': UA }, 20000);
}

// ── 4. vidlink provider raw + Range probes on the returned mp4s ──
try {
  const vidlink = require_(path.join(__dirname, '..', 'src', 'nuvio', 'vidlink.cjs'));
  for (const c of CASES) {
    const streams = await Promise.race([
      vidlink.getStreams(c.tmdb, 'movie', null, null),
      new Promise(r => setTimeout(() => r(null), 30000)),
    ]);
    if (!Array.isArray(streams)) { out.probes[`vidlink_${c.name}`] = { error: 'timeout/non-array' }; continue; }
    const dump = streams.map(s => { const { url, ...rest } = s; return { ...rest, url: SHORT(url, 80) }; });
    out.probes[`vidlink_${c.name}`] = { count: streams.length, streams: dump };
    // Range-probe the mp4 URLs for real size
    const probes = {};
    for (const s of streams.slice(0, 4)) {
      if (!s?.url || !s.url.includes('.mp4')) continue;
      probes[new URL(s.url).pathname.slice(-30)] = await rangeProbe(s.url);
    }
    out.probes[`vidlink_${c.name}_rangeProbes`] = probes;
  }
} catch (e) { out.probes.vidlink = { error: SHORT(e?.message || e, 200) }; }

// ── 5. pixeldrain file metadata API (moviesdrivev2 direct files) ──
for (const id of ['c3ZSFKCz', 'ZfgkqD8j']) {
  out.probes[`pixeldrain_${id}`] = await getJson(`https://pixeldrain.com/api/file/${id}`, { 'User-Agent': UA }, 12000);
}

// ── 6. dexter API raw detail (already gives subs; look for more) ──
for (const c of CASES) {
  out.probes[`dexter_${c.name}`] = await getJson(`https://dexter.pw/api/movie/${c.tmdb}`, { 'User-Agent': UA }, 20000);
}

// ── 7. vidy provider raw ──
try {
  const vidy = require_(path.join(__dirname, '..', 'src', 'nuvio', 'vidy.cjs'));
  const streams = await Promise.race([
    vidy.getStreams({ tmdbId: '27205', mediaType: 'movie', title: 'Inception', year: 2010 }),
    new Promise(r => setTimeout(() => r(null), 35000)),
  ]);
  if (Array.isArray(streams)) {
    const dump = streams.slice(0, 6).map(s => { const { url, ...rest } = s; return { ...rest, url: SHORT(url, 70), subCount: Array.isArray(s.subtitles) ? s.subtitles.length : undefined }; });
    const keyset = {};
    for (const s of streams) for (const k of Object.keys(s || {})) keyset[k] = (keyset[k] || 0) + 1;
    out.probes.vidy_provider = { count: streams.length, fieldCounts: keyset, sample: dump };
  } else out.probes.vidy_provider = { error: 'timeout/non-array' };
} catch (e) { out.probes.vidy_provider = { error: SHORT(e?.message || e, 200) }; }

// ── 8. moviesdrive_v2 provider raw (heavy chain; bounded) ──
try {
  const mdv2 = require_(path.join(__dirname, '..', 'src', 'nuvio', 'moviesdrive_v2.cjs'));
  const streams = await Promise.race([
    mdv2.getStreams('27205', 'movie', null, null),
    new Promise(r => setTimeout(() => r(null), 55000)),
  ]);
  if (Array.isArray(streams)) {
    const dump = streams.map(s => { const { url, ...rest } = s; return { ...rest, url: SHORT(url, 70) }; });
    out.probes.moviesdrive_v2_provider = { count: streams.length, streams: dump };
  } else out.probes.moviesdrive_v2_provider = { error: 'timeout/non-array' };
} catch (e) { out.probes.moviesdrive_v2_provider = { error: SHORT(e?.message || e, 200) }; }

const resultsPath = path.join(__dirname, 'task285b_api_mine_results.json');
fs.writeFileSync(resultsPath, JSON.stringify(out, null, 1));
console.log(`saved ${resultsPath}`);
// Console: compact digest
for (const [k, v] of Object.entries(out.probes)) {
  console.log(`\n=== ${k} ===`);
  console.log(JSON.stringify(summarizePayload(v), null, 1).slice(0, 1800));
}
