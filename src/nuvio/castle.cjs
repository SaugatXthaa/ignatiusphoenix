// src/nuvio/castle.cjs — Castle (com.external.castle) clean scraper
// ─────────────────────────────────────────────────────────────────────────────
// Reverse-engineered from the deobfuscated Nuvio provider
// (download/deobfuscated/castle.deobfuscated.js) and LIVE-VERIFIED end-to-end
// from the sandbox before integration (Task 110 probes 1-5):
//
//   1. GET  /v0.1/system/getSecurityKey/1?channel=IndiaA&clientType=1&lang=en-US
//        → { code:200, data:"ZkpBVG0qa2dmSg==" }   (PLAINTEXT security key)
//   2. Key derivation: keyIv = base64decode(securityKey) ‖ "T!BgJB"
//        → truncated / zero-padded to 16 bytes; key == iv (AES-128-CBC, Pkcs7)
//   3. GET  /film-api/v1.1.0/movie/searchByKeyword?keyword=… → { data:"<b64>" }
//        AES-128-CBC decrypt → { data:{ rows:[{id,title,name,redirectId…}] } }
//   4. GET  /film-api/v1.9.9/movie?movieId=… → seasons[]+episodes[]
//        (TV: each season has its own movieId — refetch for the target season;
//         each episode carries tracks[] = per-language audio entries with
//         videos[] = { resolution(1=480,2=720,3=1080), resolutionDescription,
//         size, premiumProPermission } and sometimes inline subtitles[])
//   5. POST /film-api/v2.0.1/movie/getVideo2  (JSON body, apkSignKey)
//        { movieId, episodeId, [languageId], resolution } →
//        { videoUrl, videos[], subtitles[{url,abbreviate,title}] }
//
// PLAYBACK VERIFICATION (sandbox, 2026-09-27):
//   - The returned videoUrl is an HLS MEDIA playlist (index_NNN.m3u8?auth_key=…)
//     whose segments are .jpg-NAMED but are REAL MPEG-TS (0x47 sync verified,
//     FFmpeg/h264/eng service header visible) — anti-hotlink disguise only.
//   - Master playlist answers 200 #EXTM3U with ANY headers (plain / Chrome /
//     +Referer) → ship DIRECT (no proxy, no headers baked).
//   - Resolution 3 (FHD 1080P) on premium-flagged tracks returns an EMPTY
//     videoUrl — we therefore pick the highest NON-premium resolution from the
//     videos[] metadata BEFORE requesting (2 requests max per stream).
//   - Subtitle .vtt files (img1.f*.com/subtitle/…) answer 200 with any headers
//     → ship direct (verified byte content "WEBVTT").
//   - Quality ceiling is FHD 1080P (the app's resolution enum is 1/2/3); sizes
//     are real bytes from the API.
//
// Multi-language: per-track (languageId) fetches produce per-AUDIO-language
// cards (e.g. "Castle [Tamil]"); the shared (no languageId) response is always
// fetched as the default-audio card. Subtitle tracks are the UNION of the
// shared response subtitles + per-track subtitles, deduped by URL, attached to
// EVERY card (multi-language subtitle files: abbreviate is the lang code).

'use strict';

const crypto = require('crypto');
const { env, CASTLE_APK_SIGN_KEY } = require('../utils/site-secrets.cjs');
const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');

const CASTLE_BASE = env('CASTLE_API_BASE', 'https://api.hlowb.com');
const CASTLE_CHANNEL = env('CASTLE_CHANNEL', 'IndiaA');
const CASTLE_CLIENT = '1';
const CASTLE_LANG = 'en-US';
const CASTLE_PKG = env('CASTLE_PACKAGE', 'com.external.castle');
const CASTLE_SALT = env('CASTLE_SALT', 'T!BgJB');
// CASTLE_APK_SIGN_KEY comes from site-secrets.cjs (central rotation registry)

const API_HEADERS = {
  'User-Agent': 'okhttp/4.9.3',
  Accept: 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  Connection: 'Keep-Alive',
  Referer: CASTLE_BASE,
};

const KEY_TTL_MS = 60 * 60 * 1000; // security key rotates rarely; refresh hourly
const TRACK_CARD_CAP = 3;          // max per-language cards (bounds latency)

let _sec = null; // { key, keyIv, ts }

function log(...a) { if (process.env.CASTLE_DEBUG) console.log('[castle]', ...a); }

// ── crypto ───────────────────────────────────────────────────────────────────
function deriveKeyIv(securityKey) {
  const raw = Buffer.concat([Buffer.from(String(securityKey), 'base64'), Buffer.from(CASTLE_SALT, 'utf8')]);
  if (raw.length < 16) return Buffer.concat([raw, Buffer.alloc(16 - raw.length)]);
  if (raw.length > 32) return raw.subarray(0, 32);
  return raw; // 16 → aes-128, 17-32 → aes-256 (future-proof)
}

function castleDecrypt(cipherB64, keyIv) {
  const data = Buffer.from(String(cipherB64 || ''), 'base64');
  if (data.length === 0) throw new Error('empty ciphertext');
  const algo = keyIv.length === 32 ? 'aes-256-cbc' : 'aes-128-cbc';
  const decipher = crypto.createDecipheriv(algo, keyIv, keyIv); // key == iv per upstream
  decipher.setAutoPadding(true);
  const out = Buffer.concat([decipher.update(data), decipher.final()]);
  const text = out.toString('utf8');
  if (!text) throw new Error('decrypt produced empty string');
  return text;
}

// Response envelope: most endpoints answer {code,msg,data:"<base64 cipher>"}.
// getSecurityKey answers {code,msg,data:"<plaintext key>"} — handled by caller.
async function apiCall(path, { method = 'GET', body, json } = {}) {
  const res = await fetch(CASTLE_BASE + path, {
    method,
    headers: json ? { ...API_HEADERS, 'Content-Type': 'application/json' } : API_HEADERS,
    body,
    // Task 189: the only Castle transport had NO deadline — the wrapper's
    // 27s race abandoned the caller but the underlying fetch (and its
    // socket/slot) lived on for minutes. Cap the request itself.
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    try { res.body?.cancel().catch(() => {}); } catch {}
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${path.split('?')[0]}`);
  }
  const text = (await boundedFetchText(res)).trim();
  if (!text) throw new Error(`empty response for ${path.split('?')[0]}`);
  // data-as-string = encrypted payload; caller decrypts with the session key
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.data === 'string') return { cipher: parsed.data, code: parsed.code };
    return { plain: parsed };
  } catch { /* non-JSON envelope — treat whole body as cipher */ }
  return { cipher: text };
}

async function getSecurityKey(force = false) {
  if (_sec && !force && Date.now() - _sec.ts < KEY_TTL_MS) return _sec;
  // NOTE: apiCall classifies any string `data` as an encrypted payload — but
  // THIS endpoint's data string IS the plaintext security key (verified:
  // {"code":200,"msg":"OK","data":"ZkpBVG0qa2dmSg=="}). Read it from `cipher`.
  const { cipher, plain } = await apiCall(`/v0.1/system/getSecurityKey/${CASTLE_CLIENT}?channel=${CASTLE_CHANNEL}&clientType=${CASTLE_CLIENT}&lang=${CASTLE_LANG}`);
  const data = plain ? (plain && plain.data) : cipher;
  if (!data || typeof data !== 'string') {
    throw new Error(`security key API error: ${String(JSON.stringify(plain ?? cipher)).slice(0, 120)}`);
  }
  const keyIv = deriveKeyIv(data);
  _sec = { key: data, keyIv, ts: Date.now() };
  log('security key acquired');
  return _sec;
}

async function decryptCall(path, opts, { attempt = 0 } = {}) {
  const sec = await getSecurityKey();
  const { cipher, plain } = await apiCall(path, opts);
  if (plain) return plain;
  try {
    return JSON.parse(castleDecrypt(cipher, sec.keyIv));
  } catch (e) {
    // Key rotated server-side → refresh ONCE and retry the whole call
    if (attempt === 0) {
      log('decrypt failed — refreshing security key:', e.message);
      await getSecurityKey(true);
      return decryptCall(path, opts, { attempt: 1 });
    }
    throw e;
  }
}

const unwrap = (payload) => (payload && payload.data && typeof payload.data === 'object') ? payload.data : (payload || {});

// ── API steps ────────────────────────────────────────────────────────────────
async function searchByKeyword(keyword) {
  const qs = new URLSearchParams({
    channel: CASTLE_CHANNEL, clientType: CASTLE_CLIENT, keyword: String(keyword).slice(0, 80),
    lang: CASTLE_LANG, mode: '1', packageName: CASTLE_PKG, page: '1', size: '30',
  });
  const res = await decryptCall(`/film-api/v1.1.0/movie/searchByKeyword?${qs}`);
  return unwrap(res).rows || [];
}

async function getDetails(movieId) {
  const qs = `channel=${CASTLE_CHANNEL}&clientType=${CASTLE_CLIENT}&lang=${CASTLE_LANG}&movieId=${encodeURIComponent(movieId)}&packageName=${CASTLE_PKG}`;
  const res = await decryptCall(`/film-api/v1.9.9/movie?${qs}`);
  return unwrap(res);
}

async function getVideo2({ movieId, episodeId, languageId, resolution = 2 }) {
  const body = {
    mode: '1', appMarket: 'GuanWang', clientType: CASTLE_CLIENT, woolUser: 'false',
    apkSignKey: CASTLE_APK_SIGN_KEY, androidVersion: '13',
    movieId: String(movieId), episodeId: String(episodeId),
    isNewUser: 'true', resolution: String(resolution), packageName: CASTLE_PKG,
  };
  if (languageId != null) body.languageId = String(languageId);
  const qs = `clientType=${CASTLE_CLIENT}&packageName=${CASTLE_PKG}&channel=${CASTLE_CHANNEL}&lang=${CASTLE_LANG}`;
  const res = await decryptCall(`/film-api/v2.0.1/movie/getVideo2?${qs}`, { method: 'POST', json: true, body: JSON.stringify(body) });
  return unwrap(res);
}

// ── helpers ──────────────────────────────────────────────────────────────────
const RES_DESCRIPTIONS = { 1: '480p', 2: '720p', 3: '1080p' };
function resolutionToHeight(resolution) {
  const n = Number(resolution);
  if (n >= 3) return 1080;
  if (n === 2) return 720;
  if (n === 1) return 480;
  return undefined;
}
function qualityFromDescription(desc, resolution) {
  const m = String(desc || '').match(/(\d{3,4})\s*P/i);
  if (m) return `${m[1]}p`;
  return `${resolutionToHeight(resolution) || ''}p` || 'Auto';
}
function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`;
}

function normalizeSubtitle(s) {
  if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) return null;
  const lang = String(s.abbreviate || s.languageId || '').trim() || 'en';
  const label = String(s.title || s.abbreviate || 'Subtitles').trim();
  return { id: lang, url: s.url, lang: label };
}

// Highest non-premium resolution available in a videos[]/track list
function pickResolution(videos, fallback = 2) {
  if (!Array.isArray(videos) || videos.length === 0) return fallback;
  const usable = videos.filter(v => v && !v.premiumProPermission);
  const pool = usable.length > 0 ? usable : videos;
  return Math.max(...pool.map(v => Number(v.resolution) || 0), 0) || fallback;
}

function findVideoForResolution(videos, resolution) {
  const v = (videos || []).find(x => Number(x.resolution) === Number(resolution));
  return v || (videos || [])[0] || null;
}

// ── matching (Task 146) ───────────────────────────────────────────────────────
// The old matcher was first-substring-match: for "Demon Slayer: Kimetsu no
// Yaiba Infinity Castle" (movie) the FIRST row, the TV series "Demon Slayer:
// Kimetsu no Yaiba", satisfied norm(want).includes(t) and won — the movie (a
// LOWER row with FULL title coverage) was never reached, and the card played
// series episode 1 with a correct-looking title. User-visible: "Castle source
// is playing random animes for demon slayer infinity castle".
//
// New matcher (measured against the live index):
//   rows for that keyword = ["Demon Slayer: Kimetsu no Yaiba" (series),
//     "Demon Slayer -Kimetsu no Yaiba- The Movie: Infinity Castle" (movie), …]
//   → token coverage requires EVERY want-token to appear in the row title;
//     the series row lacks "infinity"+"castle" tokens → scored 0; the movie
//     row covers all tokens → wins. Exact-equality still wins outright.
//   → movie requests then GUARD against series rows via getDetails (a series
//     carries multiple seasons/episodes; a movie has exactly one episode).
function normTokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(/\s+/).filter(Boolean);
}
function pickCandidateRow(rows, want, isTv) {
  const wantToks = normTokens(want);
  const wantNorm = wantToks.join(' ');
  if (!wantToks.length) return { row: rows[0] || null, rest: rows.slice(1) };

  const scored = [];
  for (const r of rows) {
    const title = String(r.title || r.name || '');
    const toks = normTokens(title);
    if (!toks.length) continue;
    const tSet = new Set(toks);
    const covered = wantToks.filter(t => tSet.has(t)).length;
    const exact = toks.join(' ') === wantNorm ? 1 : 0;
    // publishTime "2025-01-15 …" → year token for the tiebreak
    const rowYear = String(r.publishTime || '').match(/(19|20)\d{2}/)?.[0] || '';
    scored.push({ r, exact, coverage: covered / wantToks.length, full: covered === wantToks.length, rowYear });
  }
  // exact > full-coverage (prefer shorter titles = fewer extra tokens) > year closeness
  scored.sort((a, b) =>
    b.exact - a.exact ||
    (Number(b.full) - Number(a.full)) ||
    (a.coverage - b.coverage) || // fewer extra tokens = tighter title
    0);
  // full-coverage candidates first (exact sorts into the same bucket via coverage=1)
  const full = scored.filter(s => s.full);
  const pool = (full.length ? full : scored).map(s => s.r);
  return { row: pool[0] || null, rest: pool.slice(1) };
}

function isLikelySeriesDetails(details) {
  const seasons = Array.isArray(details?.seasons) ? details.seasons.length : 0;
  const episodes = Array.isArray(details?.episodes) ? details.episodes.length : 0;
  return seasons > 1 || episodes > 1;
}

// ── main ─────────────────────────────────────────────────────────────────────
// getStreams(tmdbId, type, season, episode) → array of stream objects:
//   { name, title, url, quality, size, subtitles: [{id,url,lang}], audioTracks }
async function getStreams(tmdbId, type = 'movie', season = null, episode = null) {
  const isTv = String(type) === 'tv';
  log(`getStreams tmdb=${tmdbId} type=${type} S=${season} E=${episode}`);

  // 1. Search — TMDB title + year gives the sharpest keyword (Castle search is
  //    loose: "Breaking Bad" returns 30 rows of "Bad …" noise; year disambiguates)
  const rows = await searchByKeyword(tmdbId.keyword || String(tmdbId.title || ''));
  if (rows.length === 0) { log('no search results'); return []; }

  const want = String(tmdbId.title || '').toLowerCase().trim();
  // Task 146: token-coverage candidates in preference order. The first
  // substring hit is no longer accepted blindly — see pickCandidateRow.
  const { row: firstRow, rest: candidateRest } = pickCandidateRow(rows, want, isTv);
  if (!firstRow) { log('no usable search row'); return []; }

  // 2. Details — TV: walk into the target season's movieId when it differs.
  //    MOVIE GUARD: a matched row whose details carry multiple seasons or
  //    episodes is a SERIES (measured: the Infinity Castle movie request
  //    matched the "Demon Slayer: Kimetsu no Yaiba" series row and shipped
  //    its episode 1 as the movie). Walk the candidate list until a movie-
  //    shaped item matches; fail-honest when none does.
  const resolveCandidate = async (row) => {
    const movieId = String(row.id || row.redirectId || row.redirectIdStr || '');
    if (!movieId) return null;
    const details = await getDetails(movieId);
    if (!isTv && isLikelySeriesDetails(details)) return null;
    return { movieId, details };
  };

  let currentId = '', details = null;
  let candidates = firstRow ? [firstRow, ...candidateRest] : [];
  for (const cand of candidates.slice(0, 3)) { // bounded: 3 details calls max
    try {
      const resolved = await resolveCandidate(cand);
      if (resolved) {
        currentId = resolved.movieId;
        details = resolved.details;
        log(`match: ${cand.title || cand.name} (${currentId})`);
        break;
      }
      log(`candidate "${cand.title || cand.name}" is a series — skipping (movie request)`);
    } catch (e) {
      log(`candidate resolve failed: ${e.message}`);
    }
  }
  if (!details) { log('no movie-shaped candidate'); return []; }
  if (isTv && season) {
    const seasonRow = (details.seasons || []).find(s => Number(s.number) === Number(season));
    if (seasonRow?.movieId && String(seasonRow.movieId) !== currentId) {
      currentId = String(seasonRow.movieId);
      details = await getDetails(currentId);
      log(`season ${season} → movieId ${currentId}`);
    }
  }

  // 3. Episode
  const episodes = details.episodes || [];
  let ep = null;
  if (isTv && episode) ep = episodes.find(e => Number(e.number) === Number(episode)) || null;
  else ep = episodes[0] || null;
  if (!ep?.id) { log('no episode id'); return []; }

  // 4. Subtitle union — collected from every response, attached to all cards
  const subtitleMap = new Map(); // url → track
  const collectSubs = (list) => {
    for (const s of (list || [])) {
      const t = normalizeSubtitle(s);
      if (t && !subtitleMap.has(t.url)) subtitleMap.set(t.url, t);
    }
  };
  collectSubs(ep.tracks?.flatMap(t => t.subtitles || []));

  // 5. Shared card (default audio) — always fetched. First request probes the
  //    videos[] metadata; if a HIGHER non-premium resolution exists than the
  //    one requested, refetch once at that resolution for the real videoUrl.
  const streams = [];
  const episodeLabel = isTv && season && episode
    ? `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`
    : '';
  const titleBase = tmdbId.title || details.title || details.name || 'Unknown';
  const displayTitle = episodeLabel
    ? `${titleBase} ${episodeLabel}`
    : `${titleBase}${tmdbId.year ? ` (${tmdbId.year})` : ''}`;

  const buildCard = (data, langLabel, videosList, resolutionUsed) => {
    const url = data.videoUrl || (Array.isArray(data.videos) && data.videos.find(v => v.url)?.url);
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return false;
    const videoMeta = findVideoForResolution(videosList, resolutionUsed);
    const height = resolutionToHeight(resolutionUsed) || 720;
    const quality = qualityFromDescription(videoMeta?.resolutionDescription, resolutionUsed);
    const sizeBytes = Number(videoMeta?.size) > 0 ? Number(videoMeta.size) : (Number(data.size) > 0 ? Number(data.size) : undefined);
    const subs = [...subtitleMap.values()];
    streams.push({
      name: `Castle${langLabel ? ` [${langLabel}]` : ''} - ${quality}`,
      title: `${displayTitle} — ${quality}${sizeBytes ? ` · ${formatSize(sizeBytes)}` : ''}${subs.length ? ` · ${subs.length} subtitle track${subs.length > 1 ? 's' : ''}` : ''}`,
      url,
      quality,
      size: formatSize(sizeBytes),
      subtitles: subs,
      audioTracks: (ep.tracks || []).map(t => t.languageName || t.abbreviate).filter(Boolean),
      provider: 'castle',
      resolution: resolutionUsed,
    });
    return true;
  };

  const shared = await getVideo2({ movieId: currentId, episodeId: ep.id, resolution: 2 });
  collectSubs(shared.subtitles);
  const sharedVideos = shared.videos || [];
  const bestShared = pickResolution(sharedVideos, 2);
  if (!buildCard(shared, '', sharedVideos, 2) && bestShared !== 2) {
    const retry = await getVideo2({ movieId: currentId, episodeId: ep.id, resolution: bestShared });
    collectSubs(retry.subtitles);
    buildCard(retry, '', retry.videos || sharedVideos, bestShared);
  } else if (bestShared > 2) {
    // upgrade: probe said a higher non-premium tier exists — refetch for its URL
    const up = await getVideo2({ movieId: currentId, episodeId: ep.id, resolution: bestShared });
    collectSubs(up.subtitles);
    buildCard(up, '', up.videos || sharedVideos, bestShared) || buildCard(shared, '', sharedVideos, 2);
  }

  // 6. Per-language cards — details.tracks[].videos[] carries each track's
  //    resolution ladder + premium flags, so ONE request per track suffices.
  const tracks = (ep.tracks || []).filter(t => t.existIndividualVideo && t.languageId != null);
  for (const track of tracks.slice(0, TRACK_CARD_CAP)) {
    if (streams.length >= 6) break; // overall card cap
    const langLabel = track.languageName || track.abbreviate || 'Audio';
    const res = pickResolution(track.videos, 2);
    try {
      const data = await getVideo2({ movieId: currentId, episodeId: ep.id, languageId: track.languageId, resolution: res });
      collectSubs(data.subtitles);
      buildCard(data, langLabel, data.videos || track.videos, res);
    } catch (e) {
      log(`track ${langLabel} failed:`, e.message);
    }
  }

  // 7. Ship-time duration validation (Task 146). Measured failure class: a
  //    wrong-type match played a 24-min series episode as a 156-min movie —
  //    and the hscow/hlowb CDN signs URLs per mint, so a dead/rotated link can
  //    also ship. Fetch each card's media playlist (small, any headers —
  //    Task 110 verified plain 200 #EXTM3U), sum EXTINF, and keep only cards
  //    whose runtime fits the request shape:
  //      movie → ≥55 min (kills series episodes / trailers / error loops)
  //      tv    → 12–120 min (episode window; anime OVAs included)
  //    A playlist that won't fetch or isn't #EXTM3U rejects the card too —
  //    the player would hit the exact same failure.
  const validateDuration = async (url) => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      // Task 390 (audit-cf-run1: nuvio-bare-fetch-tier castle): card URLs are upstream getVideo2 output —
      // guarded fetch; EGRESS_PRIVATE → catch → false (card dropped, same verdict as a dead playlist).
      const res = await guardedProbeFetch(url, { headers: { 'User-Agent': 'okhttp/4.9.3' }, signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return false;
      const body = await boundedFetchText(res)
      if (!body.includes('#EXTM3U')) return false;
      let total = 0;
      for (const m of body.matchAll(/#EXTINF:([\d.]+)/g)) total += parseFloat(m[1]);
      const minutes = total / 60;
      if (isTv) return minutes >= 12 && minutes <= 120;
      return minutes >= 55;
    } catch { return false; }
  };
  const verdicts = await Promise.all(streams.slice(0, 6).map(s => validateDuration(s.url)));
  const valid = streams.filter((s, i) => verdicts[i]);
  if (valid.length < streams.length) log(`duration validation dropped ${streams.length - valid.length} card(s)`);
  if (valid.length === 0) { log('all cards failed duration validation'); return []; }
  streams.length = 0;
  streams.push(...valid);

  // 8. Highest quality first
  streams.sort((a, b) => (b.resolution || 0) - (a.resolution || 0));
  log(`returning ${streams.length} streams, ${subtitleMap.size} subtitle tracks`);
  return streams;
}

module.exports = { getStreams, getSecurityKey, castleDecrypt, deriveKeyIv, pickResolution, qualityFromDescription, resolutionToHeight };
