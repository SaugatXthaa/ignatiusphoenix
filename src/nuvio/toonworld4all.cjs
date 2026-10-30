// toonworld4all.me — toon/anime multi-audio source scraper (CJS provider port)
// =========================================================================
// Task 275 — production port of the user-uploaded draft
// (/home/z/my-project/upload/toonworld4all.js), live-verified against the
// real site before porting. Self-contained CJS module; no other source's
// code path is touched.
//
// WHY THE DRAFT COULD NOT SHIP AS-IS (all measured 2026-10-14):
//   1. Its safeFetch is plain node fetch — toonworld4all.me 403s plain
//      fetch (5630b challenge body) regardless of UA; got-scraping passes
//      (200, full article grid). Draft would have delivered 0 everywhere.
//   2. Its hubcloud generator step (gamerxyt.com/hubcloud.php) returns a
//      literal "404 !" body for the current token flow — the repo's own
//      HubCloud extractor resolves the SAME pages correctly (measured:
//      R2 + pixeldrain finals for a /drive/ page). So this port ships
//      hubcloud/gdflix PAGE cards resolved downstream by HubExtractor —
//      the exact KatDrama Task-209 flow — instead of the draft's dead
//      generator chain.
//
// CHAIN (all steps live-measured):
//   1. TMDB title/year lookup (numeric tmdb id, movie|tv)
//   2. Site search  GET /?s=<title>  (got-scraping; plain fetch 403s)
//   3. Score article candidates against the title (word coverage +
//      prefix boost + year boost + season bonus / series penalty)
//   4. Post page → a[href*="archive.toonworld4all"] links; series matches
//      season/episode slugs (-NxNN, -ep-N, S1 -xNN); movies take /movie/
//   5. Archive page __PROPS__ JSON → data.data.encodes[]:
//        readable.codec ("480p x264" / "720p HEVC 10bit"), readable.size,
//        files[].link = /redirect/<aes-ctr-hex-token>
//   6. AES-256-CTR decrypt (16-byte counter prefix, key 556151c9…8920f,
//      ECB keystream via crypto-js) → { url: destination }
//   7. Destination routing (per-encode families measured):
//        gdflix.dev/file/…          → _hubPage card (HubExtractor gdflix
//                                     flow — resolves series AND movies,
//                                     measured googleusercontent finals)
//        hubcloud.ist/drive/…       → _hubPage card (HubCloud buttons —
//                                     measured R2 + pixeldrain finals)
//        hubcloud.ist/video/…       → SKIPPED: series-class page whose
//                                     generator measures "404 !" (0 cards
//                                     through the real extractor, 2 probes)
//        new*.filepress.baby/…      → SKIPPED: CF "Just a moment…" 403
//        mega.nz/file/…             → SKIPPED: no extractor, never playable
//
// CARD CONTRACT (consumed by src/source/ToonWorld4All.js):
//   { url, quality: '480p'|'720p'|'1080p'|'4K', _label, _hubPage: true,
//     size: '169.33 MB', audioTracks: ['Hindi', 'Japanese', …] }
//
// STORAGE/LATENCY posture (user requirement): nothing cached on disk here —
// page-card resolution rides HubExtractor's own TTL cache; this module keeps
// only tiny in-memory maps (post/redirect) with short TTLs.

'use strict';

const { httpGet } = require('./got_scraping_helper.cjs');
const { TMDB_PRIMARY } = require('../utils/site-secrets.cjs');

const BASE_URL = 'https://toonworld4all.me';
const TMDB_API = 'https://api.themoviedb.org/3';

// 22s internal deadline (repo standard for wrapper sources; the wrapper adds
// its own race budget on top).
const DEADLINE_MS = 22000;
// Concurrent archive-page fetches (Render 0.1 CPU politeness).
const PAGE_CONCURRENCY = 3;
// Max encodes whose links we emit, best-quality first (keeps the downstream
// HubExtractor page budget in the KatDrama card-count class).
const MAX_ENCODES = 3;

// ─── tiny TTL caches (memory only) ─────────────────────────────────────────
const CACHE_TTL_MS = 10 * 60 * 1000;
const _postCache = new Map();   // cacheKey → { url, title, at }
const _archiveCache = new Map(); // archive page url → { streams, at }

function _cacheGet(map, key) {
  const hit = map.get(key);
  if (hit && (Date.now() - hit.at) < CACHE_TTL_MS) return hit.value;
  if (hit) map.delete(key);
  return null;
}
function _cacheSet(map, key, value) {
  if (map.size > 256) map.clear(); // crude bound; keys are per-title/url
  map.set(key, { value, at: Date.now() });
}

// ─── title normalization + scoring (draft logic, kept — measured sane) ─────
function normalizeTitle(value) {
  if (!value) return '';
  return String(value)
    .toLowerCase()
    .replace(/^download\s+/i, '')
    .replace(/\b(the|a|an)\b/g, '')
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreSearchResult(resultTitle, targetTitle, targetYear, isSeries, seasonNumber) {
  const normalizedTarget = normalizeTitle(targetTitle);
  const normalizedResult = normalizeTitle(resultTitle);
  const targetWords = normalizedTarget.split(' ').filter(Boolean);
  const matchedWords = targetWords.filter((w) => normalizedResult.indexOf(w) !== -1);

  if (targetWords.length > 0 && matchedWords.length === 0) return -1;

  let score = targetWords.length > 0 ? matchedWords.length / targetWords.length : 0;

  if (normalizedResult.indexOf(normalizedTarget) === 0) score += 0.35;
  else if (normalizedResult.indexOf(normalizedTarget) !== -1) score += 0.15;

  if (targetYear && resultTitle.indexOf(String(targetYear)) !== -1) score += 0.25;

  if (isSeries) {
    const paddedSeason = String(seasonNumber).padStart(2, '0');
    const seasonPattern = new RegExp(
      '\\b(?:Season\\s*0*' + seasonNumber + '|S' + paddedSeason + '|S0*' + seasonNumber + ')\\b',
      'i'
    );
    if (seasonPattern.test(resultTitle)) score += 0.4;
    else if (/\b(?:Season\s*\d+|S\d{1,2})\b/i.test(resultTitle)) score -= 0.45;
  } else if (/\b(?:Season\s*\d+|S\d{1,2}|Episodes)\b/i.test(resultTitle)) {
    score -= 0.4;
  }

  return score;
}

// ─── TMDB ───────────────────────────────────────────────────────────────────
async function fetchTmdbMetadata(tmdbId, isSeries) {
  const numericId = String(tmdbId || '').replace(/\D/g, '');
  if (!numericId || !TMDB_PRIMARY) return null;
  try {
    const body = await httpGet(
      TMDB_API + '/' + (isSeries ? 'tv' : 'movie') + '/' + numericId + '?api_key=' + TMDB_PRIMARY
    );
    const data = JSON.parse(body);
    if (!data) return null;
    const title = isSeries ? (data.name || data.original_name) : (data.title || data.original_title);
    const releaseDate = isSeries ? data.first_air_date : data.release_date;
    if (title) {
      return {
        title,
        year: releaseDate ? parseInt(String(releaseDate).split('-')[0], 10) : null,
      };
    }
  } catch { /* honest null */ }
  return null;
}

// ─── search ─────────────────────────────────────────────────────────────────
async function searchPosts(query, metadata, isSeries, seasonNumber) {
  let html;
  try {
    html = await httpGet(BASE_URL + '/?s=' + encodeURIComponent(query));
  } catch {
    return [];
  }
  if (!html || html.length < 500) return [];

  const candidates = [];
  const articleRe = /<article[\s\S]*?<\/article>/g;
  let m;
  while ((m = articleRe.exec(html)) !== null) {
    const block = m[0];
    const hrefMatch = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/)
      || block.match(/class="entry-title"[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/)
      || block.match(/<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!hrefMatch) continue;
    const url = hrefMatch[1].trim();
    const title = hrefMatch[2].replace(/<[^>]+>/g, '').replace(/&#8217;|&#8216;/g, "'")
      .replace(/&#038;|&amp;/g, '&').replace(/&#[0-9]+;/g, '').trim();
    if (!url || !title || /shows-list|movies-list/i.test(url)) continue;
    if (!/^https?:\/\//.test(url)) continue;

    const score = scoreSearchResult(title, metadata.title, metadata.year, isSeries, seasonNumber);
    if (score >= 0.35) candidates.push({ url, title, score });
  }
  return candidates;
}

async function findBestMatchingPost(metadata, isSeries, seasonNumber, cacheKey) {
  const cached = _cacheGet(_postCache, cacheKey);
  if (cached) return cached;

  const normalizedQuery = metadata.title
    .toLowerCase()
    .replace(/[()[\]!?&'",:._-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const shortQuery = normalizedQuery.split(' ').slice(0, 3).join(' ');

  const queries = normalizedQuery ? [normalizedQuery] : [];
  if (shortQuery && shortQuery !== normalizedQuery) queries.push(shortQuery);

  const results = await Promise.all(
    queries.map((q) => searchPosts(q, metadata, isSeries, seasonNumber).catch(() => []))
  );

  const seen = new Set();
  let best = null;
  for (const candidates of results) {
    for (const c of candidates) {
      if (seen.has(c.url)) continue;
      seen.add(c.url);
      if (!best || c.score > best.score) best = c;
    }
  }
  if (best) _cacheSet(_postCache, cacheKey, best);
  return best;
}

// ─── AES-256-CTR redirect-token decrypt (draft port, live-verified) ────────
const REDIRECT_KEY = '556151c9cefdee6ea51aec956e6b8682312bb609c0167d4adc71f365a928920f';

function hexToBytes(hex) {
  const bytes = [];
  for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return bytes;
}
function bytesToWordArray(bytes) {
  const words = [];
  for (let i = 0; i < bytes.length; i += 4) {
    words.push(
      ((bytes[i] || 0) << 24) | ((bytes[i + 1] || 0) << 16) |
      ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0)
    );
  }
  // lazy require keeps the module load cheap when crypto-js is already shared
  const CryptoJS = require('crypto-js');
  return CryptoJS.lib.WordArray.create(words, bytes.length);
}
function wordArrayToBytes(wordArray) {
  const bytes = [];
  for (let i = 0; i < wordArray.sigBytes; i++) {
    bytes.push((wordArray.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff);
  }
  return bytes;
}
function bytesToUtf8(bytes) {
  try {
    let encoded = '';
    for (let i = 0; i < bytes.length; i++) {
      encoded += '%' + (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    }
    return decodeURIComponent(encoded);
  } catch {
    return String.fromCharCode.apply(null, bytes);
  }
}

function decryptRedirectToken(tokenHex) {
  try {
    if (!tokenHex || tokenHex.length < 34) return null;
    const CryptoJS = require('crypto-js');
    const rawBytes = hexToBytes(tokenHex);
    const counter = rawBytes.slice(0, 16);
    const cipherBytes = rawBytes.slice(16);
    const blockCount = Math.ceil(cipherBytes.length / 16);
    const key = CryptoJS.enc.Hex.parse(REDIRECT_KEY);

    const counterBytes = [];
    for (let block = 0; block < blockCount; block++) {
      for (let i = 0; i < 16; i++) counterBytes.push(counter[i]);
      for (let i = 15; i >= 0; i--) {
        counter[i] = (counter[i] + 1) & 0xff;
        if (counter[i] !== 0) break;
      }
    }
    const keystream = wordArrayToBytes(
      CryptoJS.AES.encrypt(bytesToWordArray(counterBytes), key, {
        mode: CryptoJS.mode.ECB,
        padding: CryptoJS.pad.NoPadding,
      }).ciphertext
    );
    const plainBytes = new Array(cipherBytes.length);
    for (let i = 0; i < cipherBytes.length; i++) plainBytes[i] = cipherBytes[i] ^ keystream[i];
    const payload = JSON.parse(bytesToUtf8(plainBytes));
    return (payload && payload.url) || null;
  } catch {
    return null;
  }
}

// ─── destination routing (measured families) ───────────────────────────────
// Returns null for families we honestly cannot resolve downstream.
function classifyDestination(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (/(^|\.)gdflix\.[a-z.]+$/i.test(host) && /\/(file|mfile|d)\//.test(u.pathname)) {
      return { emit: true, url };
    }
    if (/hubcloud\.[a-z.]+$/i.test(host) && /^\/drive\/[A-Za-z0-9_-]+$/.test(u.pathname)) {
      return { emit: true, url };
    }
    // hubcloud /video/ pages: generator measures "404 !" (0 cards via the
    // real extractor, live-verified twice) — skip honestly.
    // filepress: CF "Just a moment…" — skip. mega.nz: no extractor — skip.
    return null;
  } catch {
    return null;
  }
}

// ─── archive page → streams ─────────────────────────────────────────────────
function extractEmbeddedProps(html) {
  const markerIndex = html.indexOf('__PROPS__');
  if (markerIndex === -1) return null;
  const jsonStart = html.indexOf('{', markerIndex);
  if (jsonStart === -1) return null;
  const jsonEnd = html.indexOf('</script>', jsonStart);
  if (jsonEnd === -1) return null;
  try {
    return JSON.parse(html.slice(jsonStart, jsonEnd).trim().replace(/;\s*$/, ''));
  } catch {
    return null;
  }
}

// "480p x264" → 480p, "720p HEVC 10bit" → 720p, "2160p…" / "4K" → 4K
function qualityFromCodec(codec) {
  const text = String(codec || '');
  if (/\b(2160p|4k|uhd)\b/i.test(text)) return '4K';
  const m = text.match(/\b(1080p|720p|540p|480p|360p)\b/i);
  if (m) return m[1].toLowerCase();
  return '';
}

const QUALITY_RANK = { '4K': 4, '1080p': 3, '720p': 2, '540p': 1, '480p': 1, '360p': 0, '': 0 };

// [Hindi-Tamil-Telugu-Eng-Jap] → ['Hindi', 'Tamil', 'Telugu', 'English', 'Japanese']
const LANG_MAP = {
  hindi: 'Hindi', hin: 'Hindi', hi: 'Hindi',
  english: 'English', eng: 'English', en: 'English',
  japanese: 'Japanese', jap: 'Japanese', ja: 'Japanese',
  tamil: 'Tamil', tam: 'Tamil',
  telugu: 'Telugu', tel: 'Telugu',
  korean: 'Korean', kor: 'Korean',
  chinese: 'Chinese', mandarin: 'Chinese',
  spanish: 'Spanish', french: 'French', german: 'German',
  malayalam: 'Malayalam', kannada: 'Kannada', bengali: 'Bengali',
  marathi: 'Marathi', punjabi: 'Punjabi', arabic: 'Arabic',
  portuguese: 'Portuguese', italian: 'Italian', russian: 'Russian',
};
function languagesFromTitle(postTitle) {
  const tracks = [];
  const bracket = String(postTitle || '').match(/[\[(]([^\])]+)[\])]/g) || [];
  const seen = new Set();
  for (const b of bracket) {
    const inner = b.slice(1, -1);
    if (!/audio|multi|dual|hindi|eng|jap|tamil|telugu|kor/i.test(inner)) continue;
    for (const part of inner.split(/[-,+/|&]/)) {
      const canonical = LANG_MAP[part.trim().toLowerCase()];
      if (canonical && !seen.has(canonical)) { seen.add(canonical); tracks.push(canonical); }
    }
  }
  return tracks;
}

function sanitizeFileSize(rawSize) {
  const text = String(rawSize || '');
  const match = text.match(/(\d+(?:\.\d+)?\s*(?:TB|GB|MB|KB))/i);
  return match ? match[1].replace(/\s+/g, ' ').trim() : '';
}

// Task 275 security hardening: post/archive URLs come from THIRD-PARTY HTML
// (the site's own search results and post pages). httpGet (got-scraping)
// bypasses the Fetcher's egress guard, so an injected link must never send
// this server at an internal target — both HTML fetches are host-pinned to
// the two site domains before any request is issued.
const SITE_HOST_RE = /(^|\.)toonworld4all\.me$/i;
const ARCHIVE_HOST_RE = /(^|\.)toonworld4all\.me$/i;
function assertSiteUrl(url, kind) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !(kind === 'archive' ? ARCHIVE_HOST_RE : SITE_HOST_RE).test(u.hostname)) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

async function extractArchivePageStreams(archiveUrl, postTitle, deadline) {
  const cached = _cacheGet(_archiveCache, archiveUrl);
  if (cached) return cached;

  const pinnedUrl = assertSiteUrl(archiveUrl, 'archive');
  if (!pinnedUrl) return [];

  let html;
  try {
    html = await httpGet(pinnedUrl);
  } catch {
    return [];
  }
  if (!html || html.length < 500) return [];

  const props = extractEmbeddedProps(html);
  const encodes = (props && props.data && props.data.data && props.data.data.encodes) || [];
  const audioTracks = languagesFromTitle(postTitle);

  // best-quality encodes first, capped
  const ranked = encodes
    .map((en) => ({ en, quality: qualityFromCodec((en.readable && en.readable.codec) || en.resolution) }))
    .sort((a, b) => (QUALITY_RANK[b.quality] || 0) - (QUALITY_RANK[a.quality] || 0))
    .slice(0, MAX_ENCODES);

  const streams = [];
  const seenUrls = new Set();
  for (const { en, quality } of ranked) {
    const size = sanitizeFileSize((en.readable && en.readable.size) || '');
    for (const file of (en.files || [])) {
      if (Date.now() > deadline) break;
      const link = file && file.link;
      if (!link) continue;
      let destination = link;
      const tokenMatch = String(link).match(/\/redirect\/([0-9a-fA-F]{32,})/);
      if (tokenMatch) {
        const decrypted = decryptRedirectToken(tokenMatch[1]);
        if (!decrypted) continue;
        destination = decrypted;
      }
      const verdict = classifyDestination(destination);
      if (!verdict) continue;
      const dedupeKey = String(destination).split('?')[0];
      if (seenUrls.has(dedupeKey)) continue;
      seenUrls.add(dedupeKey);
      streams.push({
        url: verdict.url,
        quality: quality || '720p',
        _label: [(en.readable && en.readable.codec) || en.resolution || '', size]
          .filter(Boolean).join(' '),
        _hubPage: true,
        size,
        ...(audioTracks.length > 0 && { audioTracks: audioTracks.slice() }),
      });
    }
  }

  if (streams.length > 0) _cacheSet(_archiveCache, archiveUrl, streams);
  return streams;
}

// ─── season/episode slug matching ───────────────────────────────────────────
function buildEpisodePattern(seasonNumber, episodeNumber) {
  const paddedSeason = String(seasonNumber).padStart(2, '0');
  let pattern = '(?:-' + seasonNumber + 'x0*' + episodeNumber +
    '|-' + paddedSeason + 'x0*' + episodeNumber +
    '|-(?:ep|episode)-?0*' + episodeNumber;
  if (seasonNumber === 1) pattern += '|-[xX]0*' + episodeNumber;
  return new RegExp(pattern + ')(?:/|\\?|$)', 'i');
}

// ─── main ───────────────────────────────────────────────────────────────────
async function getStreams(tmdbId, mediaType, season, episode) {
  const startedAt = Date.now();
  const deadline = startedAt + DEADLINE_MS;
  try {
    const isSeries = mediaType === 'tv';
    if (isSeries && (season == null || episode == null)) return [];

    const seasonNumber = isSeries ? Number(season) : null;
    const episodeNumber = isSeries ? Number(episode) : null;

    const metadata = await fetchTmdbMetadata(tmdbId, isSeries);
    if (!metadata) {
      console.log('[ToonWorld] no TMDB metadata for', tmdbId);
      return [];
    }

    const cacheKey = [metadata.title, metadata.year, isSeries ? 'S' + seasonNumber : 'M'].join('|');
    const post = await findBestMatchingPost(metadata, isSeries, seasonNumber, cacheKey);
    if (!post) {
      console.log(`[ToonWorld] ${metadata.title}: no matching post`);
      return [];
    }

    let html;
    const pinnedPost = assertSiteUrl(post.url, 'post');
    if (!pinnedPost) {
      console.log('[ToonWorld] post URL failed the site-host pin (injected link refused)');
      return [];
    }
    try {
      html = await httpGet(pinnedPost);
    } catch {
      return [];
    }
    if (!html) return [];

    const episodePattern = isSeries ? buildEpisodePattern(seasonNumber, episodeNumber) : null;
    const archiveUrls = [];
    const seenArchives = new Set();
    const linkRe = /href="(https?:\/\/archive\.toonworld4all[^"]+)"/g;
    let lm;
    while ((lm = linkRe.exec(html)) !== null) {
      const href = lm[1].trim();
      if (!href || seenArchives.has(href)) continue;
      seenArchives.add(href);
      if (isSeries) {
        if (href.indexOf('/episode/') !== -1 && episodePattern.test(href)) archiveUrls.push(href);
      } else if (href.indexOf('/movie/') !== -1) {
        archiveUrls.push(href);
      }
    }

    if (archiveUrls.length === 0) {
      console.log(`[ToonWorld] ${metadata.title}: post found (${post.score.toFixed(2)}) but no ${isSeries ? `S${seasonNumber}E${episodeNumber}` : 'movie'} archive link`);
      return [];
    }

    // bounded-concurrency archive fetches
    const batches = [];
    for (let i = 0; i < archiveUrls.length && i < 6; i += PAGE_CONCURRENCY) {
      batches.push(archiveUrls.slice(i, i + PAGE_CONCURRENCY));
    }
    let results = [];
    for (const batch of batches) {
      if (Date.now() > deadline) break;
      const batchResults = await Promise.all(
        batch.map((u) => extractArchivePageStreams(u, post.title, deadline).catch(() => []))
      );
      results = results.concat(...batchResults);
      if (results.length >= 8) break; // enough cards; keep the budget
    }

    console.log(`[ToonWorld] ${metadata.title}${isSeries ? ` S${seasonNumber}E${episodeNumber}` : ''}: post "${post.title.slice(0, 48)}" → ${archiveUrls.length} archive page(s) → ${results.length} card(s) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    return results;
  } catch (e) {
    console.log(`[ToonWorld] error: ${e && e.message}`);
    return [];
  }
}

module.exports = { getStreams, decryptRedirectToken, scoreSearchResult, qualityFromCodec, languagesFromTitle, classifyDestination };
