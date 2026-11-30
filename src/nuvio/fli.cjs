// src/nuvio/fli.cjs — Task 648
// fli.cx multi-server HLS aggregator — the owner-provided reference adapter
// (upload fli.js) ported to the repo's transport + measured egress laws.
//
// MEASUREMENTS (scripts/task648_fli_chain.mjs + task648_fli_bare.mjs +
// task648_fli_undici.mjs, sandbox + production, 2026-11-30):
//   - plain undici fetch (any headers): 403 CF "Just a moment" on fli.cx API
//     AND s.fli.cx trees — the gate is TLS-fingerprint shaped (undici + full
//     browser headers still 403), got-scraping's Chrome TLS PASSES (200).
//   - production /proxy passed the s.fli.cx tree (an expired ephemeral token
//     returned an honest upstream 404 — an upstream ANSWER, not a challenge)
//     and delivered REAL WEBVTT through /proxy for /api/subtitles/file rows.
//   - /api/sources/{imdb}?s={s}&e={e}: movies 12+ servers (Flicx 4K x2, Vega
//     4K, Sirius 4K, Rigel/Altair/Polaris 720p, Deneb, Antares...), TV same
//     shape, anime (Frieren via imdb tt22248376) serves the SAME hls server
//     grid at 1080p + an ani.pm embed row (skipped — AniPm is its own source).
//   - master playlists: real EXTM3U ladders — measured Flicx 4K =
//     RESOLUTION=3840x2160 + 1920x1080 + 1280x720 + 852x480.
//   - /api/subtitles/{imdb}[/s/e]: 696 movie tracks / 615 TV tracks across
//     ~45 languages with SDH flags — the site's own subtitle CDN.
//   - s.fli.cx source tokens are EPHEMERAL (a minutes-old master 404s) —
//     everything resolves fresh per request; this module's results are never
//     long-cached (the Source wrapper declares a short ttl per the Task-65
//     movielinkbd signed-URL lesson).
//
// DELIVERY SHAPE: raw master-variant HLS URLs + s.headers{Referer, Origin,
// User-Agent} — buildStreamResults stamps nuvioReferer/nuvioOrigin and the
// NuvioExtractor routes the tree through /proxy with whole-tree header
// injection (the measured-working path). Subtitle rows are pre-wrapped
// ${hostUrl}/proxy?url=...&referer=... (bare player fetches 403).
//
// SUBTITLE CAP: 2 tracks per language (the reference adapter's law) so a
// 696-track roster cannot wallpaper a card; SDH rows preferred within a
// language (they carry the same dialogue + the accessibility track).

'use strict';

const B = 'https://fli.cx';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_HEADERS = {
  'User-Agent': UA,
  Origin: B,
  Referer: `${B}/`,
  Accept: 'application/json, text/plain, */*',
};
// Task-394 egress-closure law (the mkvdrama precedent): every outbound dial
// passes the public-entry policy BEFORE any transport is touched.
const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs');

let gotScraping = null; // null = not-yet-loaded, false = load failed (honest fetch fallback)
async function loadGotScraping() {
  if (gotScraping !== null) return gotScraping;
  try { gotScraping = (await import('got-scraping')).gotScraping || false; }
  catch { gotScraping = false; }
  return gotScraping;
}

const _log = [];
function log(msg) {
  _log.push(msg);
  if (_log.length > 24) _log.shift();
  try { console.log(`[fli] ${msg}`); } catch { }
}
function getLog() { return _log.slice(); }

async function reqText(url, { timeoutMs = 12000, headers = {} } = {}) {
  // Task-394 egress-closure law (mkvdrama precedent): public-entry policy
  // before ANY transport dial.
  assertPublicProbeEntry(url);
  const merged = { ...BASE_HEADERS, ...headers };
  // Task 648 fix: got-scraping is ESM-only — require() throws ERR_PACKAGE_PATH_NOT_EXPORTED
  // in the CJS module and silently degraded every request to undici (measured 403 where
  // got-scraping 200s). Lazy dynamic import per the AniKage/Vidora repo pattern.
  const gs = await loadGotScraping();
  if (gs) {
    const res = await gotScraping({
      url,
      headers: merged,
      timeout: { request: timeoutMs },
      retry: { limit: 1 },
      responseType: 'text',
    });
    return { status: res.statusCode, text: res.body == null ? '' : String(res.body) };
  }
  const r = await fetch(url, { headers: merged, signal: AbortSignal.timeout(timeoutMs) });
  return { status: r.status, text: await r.text() };
}

async function reqJson(url, opts) {
  const { status, text } = await reqText(url, opts);
  if (status !== 200) return { status, json: null };
  try { return { status, json: JSON.parse(text) }; } catch { return { status, json: null }; }
}

function toAbsolute(path2) {
  if (!path2) return '';
  if (/^https?:\/\//i.test(path2)) return path2;
  return path2[0] === '/' ? B + path2 : `${B}/${path2}`;
}

function resolvePlaylistUrl(baseUrl, reference) {
  if (/^https?:\/\//i.test(reference)) return reference;
  if (reference.charAt(0) === '/') return `${/^(https?:\/\/[^/]+)/i.exec(baseUrl)[1]}${reference}`;
  return `${baseUrl.replace(/[^/]*(\?.*)?$/, '')}${reference}`;
}

// Resolution tier from a parsed width×height (the reference adapter's law).
function toResolutionTier(width, height) {
  if (width >= 3800 || height >= 2000) return 2160;
  if (width >= 2500 || height >= 1400) return 1440;
  if (width >= 1900 || height >= 1000) return 1080;
  if (width >= 1200 || height >= 700) return 720;
  return 480;
}

// Declared-quality height ("4K"/"1080p"/...) when the master lists no ladder.
function parseDeclaredHeight(text) {
  const v = String(text || '');
  if (/(?:^|[^a-z0-9])(2160[pi]?|4k|uhd)(?:[^a-z0-9]|$)/i.test(v)) return 2160;
  if (/(?:^|[^a-z0-9])(1440[pi]?|2k)(?:[^a-z0-9]|$)/i.test(v)) return 1440;
  if (/(?:^|[^0-9])1080[pi]?(?:[^0-9]|$)|(?:^|[^a-z0-9])fhd(?:[^a-z0-9]|$)/i.test(v)) return 1080;
  if (/(?:^|[^0-9])(720|480|360)[pi]?(?:[^0-9]|$)/i.test(v)) return parseInt(RegExp.$1, 10);
  return 0;
}

function parsePlaylistVariants(playlistText, playlistUrl) {
  const lines = playlistText.split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
    const resM = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
    const bwM = /BANDWIDTH=(\d+)/i.exec(line);
    let uri = i + 1;
    while (uri < lines.length && (!lines[uri].trim() || lines[uri].trim().charAt(0) === '#')) uri++;
    if (uri >= lines.length || !resM) continue;
    variants.push({
      height: toResolutionTier(parseInt(resM[1], 10), parseInt(resM[2], 10)),
      bandwidth: bwM ? parseInt(bwM[1], 10) : 0,
      url: resolvePlaylistUrl(playlistUrl, lines[uri].trim()),
    });
  }
  return variants;
}

// The site's server grid — a named multi-server roster (measured: Flicx, Vega,
// Sirius, Aldebaran, Rigel, Altair, Spica, Arcturus, Deneb, Polaris, Antares,
// Capella, Beta...). Unknown names still ship (never hardcode-only): any
// non-flicx name passes through verbatim.
const SERVER_LABELS = {
  flicx: 'Fli.cx',
  vega: 'Vega',
  sirius: 'Sirius',
  aldebaran: 'Aldebaran',
  rigel: 'Rigel',
  altair: 'Altair',
  spica: 'Spica',
  arcturus: 'Arcturus',
  deneb: 'Deneb',
  polaris: 'Polaris',
  antares: 'Antares',
  capella: 'Capella',
  beta: 'Beta',
};
function normalizeServerId(rawName) {
  const name = String(rawName || '').trim().toLowerCase();
  const id = name === 'fli.cx' ? 'flicx' : name;
  return SERVER_LABELS[id] ? id : (id ? id : null);
}
function serverLabel(id) { return SERVER_LABELS[id] || (id ? id.charAt(0).toUpperCase() + id.slice(1) : 'Server'); }

const SUBS_PER_LANG_CAP = 2;

async function fetchSubtitles(imdbId, mediaType, seasonNumber, episodeNumber, hostUrl) {
  const path2 = mediaType === 'tv'
    ? `${B}/api/subtitles/${encodeURIComponent(imdbId)}/${seasonNumber}/${episodeNumber}`
    : `${B}/api/subtitles/${encodeURIComponent(imdbId)}`;
  const { json } = await reqJson(path2, { timeoutMs: 10000 }).catch(() => ({ json: null }));
  if (!json || !Array.isArray(json.tracks)) return [];
  const counts = {};
  const tracks = [];
  for (const t of json.tracks) {
    if (!t || !t.src || !t.language) continue;
    const lang = String(t.language).trim().toLowerCase().split(',')[0] || '';
    if (!lang) continue;
    counts[lang] = (counts[lang] || 0) + 1;
    if (counts[lang] > SUBS_PER_LANG_CAP) continue;
    const raw = toAbsolute(t.src);
    // The site's subtitle CDN 403s bare player fetches (measured) — pre-wrap
    // through our /proxy so the addon egress carries the header contract.
    const url = hostUrl
      ? `${hostUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(raw)}&referer=${encodeURIComponent(`${B}/`)}&origin=${encodeURIComponent(B)}`
      : raw;
    const nameParts = [lang.toUpperCase()];
    if (t.sdh) nameParts.push('SDH');
    if (t.label) nameParts.push(String(t.label).trim().slice(0, 40));
    tracks.push({ url, lang, id: `fli${t.src.replace(/\W+/g, '').slice(-6)}`.slice(0, 24), label: nameParts.join(' · ') });
  }
  return tracks;
}

// Resolve every hls server's best variants in parallel; ships ≥720p tiers.
async function collectSourceVariants(source) {
  const serverId = normalizeServerId(source && source.name);
  if (!serverId || !source.src || source.has === false) return [];
  if (source.kind !== 'hls') return [];
  const declaredHeight = parseDeclaredHeight(source.quality);
  const masterUrl = toAbsolute(source.src);
  let playlistText = '';
  try {
    const r = await reqText(masterUrl, { timeoutMs: 12000 });
    playlistText = r.status === 200 ? r.text : '';
  } catch { playlistText = ''; }
  if (!playlistText || playlistText.indexOf('#EXTM3U') < 0) {
    // Master unavailable this draw — a declared-4K/1080p server still ships
    // its master (the player parses the ladder); only a declared sub-720
    // falls out honestly.
    if (declaredHeight >= 720) {
      return [{ serverId, url: masterUrl, height: declaredHeight, bandwidth: 0 }];
    }
    return [];
  }
  const variants = parsePlaylistVariants(playlistText, masterUrl);
  const bestByHeight = {};
  for (const v of variants) {
    if (v.height < 720) continue;
    if (!bestByHeight[v.height] || v.bandwidth > bestByHeight[v.height].bandwidth) bestByHeight[v.height] = v;
  }
  const out = Object.keys(bestByHeight).map((h) => ({ serverId, url: bestByHeight[h].url, height: Number(h), bandwidth: bestByHeight[h].bandwidth }));
  if (!out.length && declaredHeight >= 720) out.push({ serverId, url: masterUrl, height: declaredHeight, bandwidth: 0 });
  return out;
}

async function getStreams(imdbId, mediaType, season, episode, opts = {}) {
  try {
    if (!imdbId || !/^tt\d+$/i.test(String(imdbId))) return [];
    if (mediaType !== 'tv' && mediaType !== 'movie') return [];
    if (mediaType === 'tv' && (season == null || episode == null)) return [];

    const hostUrl = String(opts.hostUrl || '');
    const seasonNumber = mediaType === 'tv' ? Number(season) || 1 : null;
    const episodeNumber = mediaType === 'tv' ? Number(episode) || 1 : null;
    const sourcesPath = mediaType === 'tv'
      ? `${B}/api/sources/${encodeURIComponent(imdbId)}?s=${seasonNumber}&e=${episodeNumber}`
      : `${B}/api/sources/${encodeURIComponent(imdbId)}`;

    // Task 648 prod-verify rung: the 85-source user path bursts fli.cx alongside
    // the sweep — got-scraping THREW (timeout/reset → 'http undefined') on the
    // first user-path rounds while every solo call delivered (19/19/10 cards
    // measured). ONE bounded retry with a spaced gap gives the resolve window a
    // second chance (the Task-488 flap-ladder doctrine; the SWR union then
    // accumulates the round's finds either way). The subtitle leg rides the SAME
    // parallel window (it does not add wall time).
    const subtitlesP = fetchSubtitles(imdbId, mediaType, seasonNumber, episodeNumber, hostUrl).catch(() => []);
    let payload = null;
    let lastStatus;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = await reqJson(sourcesPath, { timeoutMs: 14000 }).catch((e) => ({ json: null, err: String(e?.message || e).slice(0, 60) }));
      payload = r.json;
      lastStatus = r.status != null ? `http ${r.status}` : (r.err ? `throw ${r.err}` : 'no-json');
      if (payload && Array.isArray(payload.sources) && payload.sources.length) break;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 2500));
    }
    const sources = payload && Array.isArray(payload.sources) ? payload.sources : [];
    if (!sources.length) {
      log(`sources empty for ${imdbId}${mediaType === 'tv' ? ` s${seasonNumber}e${episodeNumber}` : ''} (${lastStatus})`);
      return [];
    }
    const subtitles = await subtitlesP;

    const groups = await Promise.all(sources.map((s) => collectSourceVariants(s).catch(() => [])));
    const all = [].concat.apply([], groups);

    // best variant per (server, height) — the reference dedupe law
    const best = {};
    for (const v of all) {
      const key = `${v.serverId}|${v.height}`;
      if (!best[key] || v.bandwidth > best[key].bandwidth) best[key] = v;
    }
    const serverIds = Object.keys(SERVER_LABELS);
    const seen = new Set();
    const sorted = Object.keys(best)
      .map((k) => best[k])
      .filter((v) => (seen.has(v.url) ? false : (seen.add(v.url), true)))
      .sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth
        || (serverIds.indexOf(a.serverId) + 1 || 99) - (serverIds.indexOf(b.serverId) + 1 || 99))
      .slice(0, 24);

    const streams = sorted.map((v) => {
      const q = `${v.height}p`;
      const svLabel = serverLabel(v.serverId);
      const label = `Fli · ${svLabel} · ${q}`;
      const stream = {
        name: label,
        title: label,
        url: v.url,
        quality: q,
        headers: { Referer: `${B}/`, Origin: B, 'User-Agent': UA },
        _server: svLabel,
        _height: v.height,
      };
      if (subtitles.length) stream.subtitles = subtitles;
      return stream;
    });
    log(`${streams.length} card(s) for ${imdbId}${mediaType === 'tv' ? ` s${seasonNumber}e${episodeNumber}` : ''} (servers ${new Set(sorted.map((s) => s.serverId)).size}, subs ${subtitles.length})`);
    return streams;
  } catch (e) {
    log(`getStreams error: ${String(e && e.message || e).slice(0, 120)}`);
    return [];
  }
}

module.exports = { getStreams, getLog, parsePlaylistVariants, toResolutionTier, parseDeclaredHeight, normalizeServerId, resolvePlaylistUrl };
