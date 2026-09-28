// Stellar (stellar.gdn) — Direct Stream Extractor with 4K Support
// =========================================================================
// Returns DIRECT playable HLS stream URLs from stellar.gdn via api.stellar.gdn.
//
// FLOW:
//   1. GET https://api.stellar.gdn/api/challenge → PoW challenge (difficulty=4)
//   2. Solve PoW: SHA-256(challenge + nonce) starts with 4 hex zeros (~60ms)
//   3. AES-256-GCM encrypt payload with key derived from:
//      SHA-256("KT1b67W1DU2ebpGxQkMiFVyz1iaP/PeMgv/xJQDdDoU=:" + today's_date)
//   4. POST https://api.stellar.gdn/api/resolve → { url, source, availableSources }
//   5. The URL is a DIRECT HLS master playlist on cdn.reallyfast.ch
//   6. Streams work with NO auth headers — completely public once resolved
//
// The master playlist has 4 quality variants:
//   - 640x360 (360p)
//   - 1280x720 (720p)
//   - 1920x1080 (1080p)
//   - 3840x2160 (2160p / 4K UHD) ← when available!
//
// Stremio's HLS player auto-selects the highest quality variant (4K when available).
//
// USAGE:
//   const stellar = require('./stellar_all_in_one.js');
//   const streams = await stellar.getStreams('27205', 'movie');
//   const streams = await stellar.getStreams('1396', 'tv', 1, 1);

'use strict';

const crypto = require('crypto');
const { STELLAR_GDN_KEY, TMDB_SECONDARY } = require('../utils/site-secrets.cjs');

const PROVIDER_NAME = 'Stellar';
const STELLAR_GDN = 'https://stellar.gdn';
const BACKEND_URL = 'https://api.stellar.gdn';
const TMDB_API_KEY = TMDB_SECONDARY;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// AES-GCM encryption key secret (ROTATED on 2026-09-02 — found in stellar.gdn JS bundle)
// Central registry: env STELLAR_GDN_KEY overrides; rotate in site-secrets.cjs
const AES_KEY_SECRET = STELLAR_GDN_KEY;

// ---------------------------------------------------------------------------
// Solve PoW: find nonce where SHA-256(challenge + nonce) starts with `difficulty` hex zeros
// ---------------------------------------------------------------------------
function solvePoW(challenge, difficulty) {
  const target = '0'.repeat(difficulty);
  for (let a = 0; a <= 5000000; a++) {
    const hash = crypto.createHash('sha256').update(challenge + a).digest('hex');
    if (hash.startsWith(target)) return String(a);
  }
  throw new Error('PoW timed out');
}

// ---------------------------------------------------------------------------
// AES-256-GCM encrypt the payload
// Key = SHA-256(AES_KEY_SECRET + today's_date)
// Returns: { q: base64(ciphertext), s: base64(iv), t: base64(tag), d: date }
// ---------------------------------------------------------------------------
function encryptPayload(data) {
  const today = new Date().toISOString().slice(0, 10);
  const keyHash = crypto.createHash('sha256').update(AES_KEY_SECRET + today).digest();
  const aesKey = crypto.createSecretKey(keyHash);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { q: enc.toString('base64'), s: iv.toString('base64'), t: tag.toString('base64'), d: today };
}

// ---------------------------------------------------------------------------
async function getTMDBInfo(tmdbId, type) {
  const url = `https://api.themoviedb.org/3/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}?api_key=${TMDB_API_KEY}&language=en-US`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(`TMDB HTTP ${res.status}`);
  const j = await res.json();
  return { title: j.name || j.title || 'Unknown', year: (j.first_air_date || j.release_date || '').slice(0, 4), type, tmdbId: String(tmdbId) };
}

// ---------------------------------------------------------------------------
// Get challenge + solve PoW + encrypt + resolve stream URL
// Returns: { url, source, format, availableSources, subtitles }
// ---------------------------------------------------------------------------
async function resolveStreamUrl(mediaType, id, season, episode, source) {
  // 1. Get challenge
  const chRes = await fetch(`${BACKEND_URL}/api/challenge`, {
    headers: { 'User-Agent': UA, 'Origin': STELLAR_GDN, 'Referer': STELLAR_GDN + '/' },
    signal: AbortSignal.timeout(10000),
  });
  if (!chRes.ok) throw new Error(`Challenge HTTP ${chRes.status}`);
  const challenge = await chRes.json();

  // 2. Solve PoW
  const nonce = solvePoW(challenge.challenge, challenge.difficulty);

  // 3. Build + encrypt payload
  const payload = { mediaType, id: Number(id), challenge: challenge.challenge, nonce };
  if (season != null) payload.season = Number(season);
  if (episode != null) payload.episode = Number(episode);
  if (source) payload.source = source;
  const enc = encryptPayload(payload);

  // 4. POST /api/resolve
  const resRes = await fetch(`${BACKEND_URL}/api/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Origin': STELLAR_GDN, 'Referer': STELLAR_GDN + '/' },
    body: JSON.stringify(enc),
    signal: AbortSignal.timeout(15000),
  });
  if (!resRes.ok) throw new Error(`Resolve HTTP ${resRes.status}`);
  return resRes.json();
}

// ---------------------------------------------------------------------------
// Fetch subtitles via /api/subtitles (separate endpoint, requires fresh PoW).
// Returns array of { language, label, url, source } — up to 200+ multi-lang VTTs.
// Stellar.gdn has subtitles for movies + TV + anime (e.g. Naruto S1E1 has 63
// subtitles across 25+ languages: Arabic, English, French, German, Japanese, etc.)
// ---------------------------------------------------------------------------
async function fetchSubtitles(mediaType, id, season, episode) {
  try {
    // Get fresh challenge (subtitles endpoint requires its own PoW)
    const chRes = await fetch(`${BACKEND_URL}/api/challenge`, {
      headers: { 'User-Agent': UA, 'Origin': STELLAR_GDN, 'Referer': STELLAR_GDN + '/' },
      signal: AbortSignal.timeout(10000),
    });
    if (!chRes.ok) return [];
    const challenge = await chRes.json();
    const nonce = solvePoW(challenge.challenge, challenge.difficulty);

    const payload = {
      mediaType,
      id: Number(id),
      challenge: challenge.challenge,
      nonce,
    };
    if (season != null) payload.season = Number(season);
    if (episode != null) payload.episode = Number(episode);

    const r = await fetch(`${BACKEND_URL}/api/subtitles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Origin': STELLAR_GDN, 'Referer': STELLAR_GDN + '/' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return [];
    const data = await r.json();
    return Array.isArray(data.subtitles) ? data.subtitles : [];
  } catch (e) {
    console.log('[Stellar]   subtitles fetch failed: ' + e.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Probe master playlist for resolution info + audio track count
// Returns: { quality, width, height, has4K, variants, audioTracks }
// audioTracks: array of { name, url, default } — Stellar HLS has 2 audio tracks
// (typically Audio 1=Japanese, Audio 2=English for anime)
// ---------------------------------------------------------------------------
async function probeMasterPlaylist(url) {
  try {
    // UPSTREAM CHANGE (2026-09-11): playlist hosts gate on Origin/Referer
    // stellar.gdn (Nova 403s "Origin not allowed" without it) — send both so
    // quality/audio detection works for every server.
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Origin': STELLAR_GDN, 'Referer': STELLAR_GDN + '/' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const text = await res.text();
    const variants = [];
    const audioTracks = [];
    for (const line of text.split('\n')) {
      if (line.startsWith('#EXT-X-STREAM-INF')) {
        const m = line.match(/RESOLUTION=(\d+)x(\d+)/);
        const bw = line.match(/BANDWIDTH=(\d+)/);
        if (m) variants.push({ w: +m[1], h: +m[2], bw: bw ? +bw[1] : 0 });
      }
      if (line.startsWith('#EXT-X-MEDIA:TYPE=AUDIO')) {
        const nameM = line.match(/NAME="([^"]+)"/);
        const uriM = line.match(/URI="([^"]+)"/);
        const defM = line.match(/DEFAULT=(YES|NO)/);
        if (nameM && uriM) {
          audioTracks.push({
            name: nameM[1],
            url: uriM[1],
            default: defM?.[1] === 'YES',
          });
        }
      }
    }
    if (variants.length === 0) return null;
    variants.sort((a, b) => b.bw - a.bw);
    const best = variants[0];
    const r = Math.max(best.w, best.h);
    return {
      quality: r >= 3840 ? '2160p' : r >= 1920 ? '1080p' : r >= 1280 ? '720p' : 'SD',
      width: best.w, height: best.h, has4K: r >= 3840,
      variants: variants.map(v => `${v.w}x${v.h}`),
      audioTracks,
    };
  } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
function buildStream(opts) {
  const is4K = opts.quality === '2160p' || /4k/i.test(opts.qualityLabel || '');
  const label4K = is4K ? ' 4K' : '';
  return {
    name: PROVIDER_NAME + ' - ' + opts.serverLabel + label4K,
    title: opts.title,
    url: opts.url,
    quality: opts.quality || '1080p',
    type: 'application/vnd.apple.mpegurl',
    behaviorHints: { bingeGroup: opts.bingeGroup || 'stellar-' + opts.serverLabel.toLowerCase() },
    ...(opts.subtitles && opts.subtitles.length > 0 ? {
      subtitles: opts.subtitles.map(s => ({ id: s.language || 'en', url: s.url, lang: s.label || s.language || 'English' }))
    } : {}),
    // Pass through audio tracks (Stellar HLS has 2 audio tracks for anime)
    ...(opts.audioTracks && opts.audioTracks.length > 0 ? {
      audioTracks: opts.audioTracks,
    } : {}),
  };
}

// ---------------------------------------------------------------------------
// UPSTREAM CHANGE (Task 121, user report: "stellar.gdn added a new 4K server
// source"): /api/resolve now returns a `qualities` array alongside the default
// url — [{quality:'4k',url},{quality:'1080p',url},{quality:'720p',url},…].
// Each entry is its own tokenized playlist (the 4k ladder is NOT a variant of
// the default master). Every distinct-URL entry ships as its own card.
const QUALITY_LABEL_MAP = { '4k': '2160p', '1080p': '1080p', '720p': '720p', '480p': '480p', '360p': '480p' };

function qualityFromProbeOrLabel(probe, qualityLabel) {
  if (probe && probe.quality) return probe.quality;
  return QUALITY_LABEL_MAP[String(qualityLabel || '').toLowerCase()] || '1080p';
}

async function collectServerStreams(result, info, subtitles) {
  const serverLabel = result.source || 'Default';
  const candidates = [];
  const seenUrls = new Set();
  const push = (url, qualityLabel) => {
    if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url)) return;
    if (seenUrls.has(url)) return;
    seenUrls.add(url);
    candidates.push({ url, qualityLabel });
  };
  if (Array.isArray(result.qualities) && result.qualities.length > 0) {
    // 4k first, then descending — the probe re-verifies anyway
    const ranked = [...result.qualities].sort((a, b) =>
      (QUALITY_LABEL_MAP[String(a.quality).toLowerCase()] || '').localeCompare(QUALITY_LABEL_MAP[String(b.quality).toLowerCase()] || ''));
    for (const q of ranked) push(q.url, q.quality);
  }
  push(result.url, result.quality);

  const out = [];
  for (const cand of candidates.slice(0, 4)) { // per-server cap: 4 quality tiers
    const probe = await probeMasterPlaylist(cand.url);
    const quality = qualityFromProbeOrLabel(probe, cand.qualityLabel);
    const resStr = probe ? ' ' + probe.width + 'x' + probe.height : '';
    const audioTracks = probe?.audioTracks || [];
    out.push(buildStream({
      title: `${info.title} [Stellar ${serverLabel}${resStr}${quality === '2160p' ? ' 4K' : ''}]`,
      url: cand.url,
      quality,
      qualityLabel: cand.qualityLabel,
      serverLabel,
      bingeGroup: `stellar-${serverLabel.toLowerCase()}-${info.tmdbId}`,
      subtitles,
      audioTracks,
    }));
    console.log('[Stellar] + ' + serverLabel + ' (' + cand.qualityLabel + '→' + quality + '): ' + cand.url.slice(0, 70));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
async function getStreams(tmdbId, type, season, episode) {
  tmdbId = String(tmdbId);
  const isMovie = type !== 'tv';
  const mediaType = isMovie ? 'movie' : 'tv';

  if (!isMovie && (season == null || episode == null)) return [];

  console.log('[Stellar] Request: tmdb=' + tmdbId + ' type=' + type + (isMovie ? '' : ' S' + season + 'E' + episode));

  // TMDB info
  let info;
  try {
    info = await Promise.race([
      getTMDBInfo(tmdbId, type),
      new Promise((_, rej) => setTimeout(() => rej(new Error('TMDB timeout')), 10000)),
    ]);
  } catch (e) { info = { title: 'TMDB ' + tmdbId, year: '', type, tmdbId }; }
  console.log('[Stellar] TMDB: ' + info.title + (info.year ? ' (' + info.year + ')' : ''));

  const allStreams = [];

  // Resolve stream (default source — usually Orbit)
  console.log('[Stellar] Resolving stream via /api/resolve (PoW + AES-GCM)...');
  let result;
  try {
    result = await resolveStreamUrl(mediaType, tmdbId, season, episode);
    console.log('[Stellar] Resolved: source=' + result.source + ', availableSources=' + JSON.stringify(result.availableSources));
  } catch (e) {
    console.log('[Stellar] Resolve failed: ' + e.message);
    return [];
  }

  if (!result.url && !Array.isArray(result.qualities)) { console.log('[Stellar] No stream URL'); return []; }

  // Probe for resolution (4K detection) + audio tracks on the default url
  const probe = result.url ? await probeMasterPlaylist(result.url) : null;
  if (probe) {
    console.log('[Stellar] Master playlist: ' + probe.variants.join(', ') + ' → max=' + probe.width + 'x' + probe.height + ' (' + probe.quality + (probe.has4K ? ' 4K!' : '') + ')');
    if (probe.audioTracks?.length > 0) {
      console.log('[Stellar] Audio tracks: ' + probe.audioTracks.map(a => a.name + (a.default ? ' (default)' : '')).join(', '));
    }
  }

  // Fetch subtitles via separate /api/subtitles endpoint (needs fresh PoW).
  // Stellar's /api/resolve response often returns subtitles:[] even when
  // /api/subtitles returns 60-200+ multi-language VTTs. Always call /api/subtitles.
  let subtitles = result.subtitles;
  if (!Array.isArray(subtitles) || subtitles.length === 0) {
    console.log('[Stellar] Fetching subtitles via /api/subtitles (separate PoW)...');
    subtitles = await fetchSubtitles(mediaType, tmdbId, season, episode);
    console.log('[Stellar] + ' + subtitles.length + ' subtitle(s) from /api/subtitles');
  }

  const quality = probe ? probe.quality : '1080p';
  const resStr = probe ? ' ' + probe.width + 'x' + probe.height : '';
  const sourceLabel = result.source || 'Default';
  const audioTracks = probe?.audioTracks || [];

  // Task 121: default url + every distinct `qualities` entry as its own card
  const defaultCard = {
    title: `${info.title} [Stellar ${sourceLabel}${resStr}${probe && probe.has4K ? ' 4K' : ''}]`,
    url: result.url,
    quality,
    qualityLabel: result.quality,
    serverLabel: sourceLabel,
    bingeGroup: `stellar-${sourceLabel.toLowerCase()}-${tmdbId}`,
    subtitles,
    audioTracks,
  };
  const qualityCards = await collectServerStreams(result, info, subtitles);
  // keep the legacy first card only when the qualities loop didn't already
  // cover its URL (it always does when a qualities array exists)
  const covered = new Set(qualityCards.map(c => c.url));
  if (defaultCard.url && !covered.has(defaultCard.url)) allStreams.push(buildStream(defaultCard));
  allStreams.push(...qualityCards);
  console.log('[Stellar] + ' + sourceLabel + ' (' + quality + '): ' + result.url.slice(0, 80));

  // Try other available sources
  if (result.availableSources && result.availableSources.length > 1) {
    for (const src of result.availableSources) {
      if (src === result.source) continue;
      try {
        console.log('[Stellar] Trying source: ' + src + '...');
        const altResult = await resolveStreamUrl(mediaType, tmdbId, season, episode, src);
        if (altResult.url || (Array.isArray(altResult.qualities) && altResult.qualities.length)) {
          // Use altResult.subtitles if present, else reuse shared subtitles from /api/subtitles
          const altSubs = (Array.isArray(altResult.subtitles) && altResult.subtitles.length > 0)
            ? altResult.subtitles : subtitles;
          const altCards = await collectServerStreams(altResult, info, altSubs);
          allStreams.push(...altCards);
        }
      } catch (e) {
        console.log('[Stellar]   ' + src + ' failed: ' + e.message);
      }
    }
  }

  // Sort by quality (4K first)
  const qOrder = { '2160p': 0, '1080p': 1, '720p': 2, '480p': 3, 'SD': 4 };
  allStreams.sort((a, b) => (qOrder[a.quality] || 99) - (qOrder[b.quality] || 99));

  console.log('[Stellar] ' + allStreams.length + ' streams total');
  return allStreams;
}

module.exports = {
  getStreams, getTMDBInfo, solvePoW, encryptPayload,
  resolveStreamUrl, probeMasterPlaylist, fetchSubtitles,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length < 2) { console.log('Usage: node stellar_all_in_one.js <tmdbId> <movie|tv> [season] [episode]'); process.exit(1); }
  getStreams(args[0], args[1], args[2] ? parseInt(args[2]) : null, args[3] ? parseInt(args[3]) : null)
    .then(s => {
      console.log('\n=== Final streams ===');
      s.forEach((x, i) => console.log((i+1) + '. ' + x.name + ' | ' + x.quality + ' | ' + x.type + '\n   ' + x.url.slice(0, 120)));
      console.log('\nTotal: ' + s.length);
    })
    .catch(e => console.error('FATAL: ' + e.stack));
}
