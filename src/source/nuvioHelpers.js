// src/source/nuvioHelpers.js
// Shared helpers for Nuvio provider source adapters.
//
// Each Nuvio source (Cineby, DesiFlix, Goated, etc.) calls a CommonJS provider
// module that returns stream objects of the form:
//   { url, quality, title, name, size, headers: {Referer, User-Agent}, subtitles }
//
// This module provides:
//   - parseHeight(q)       — "1080p"/"4K"/"2160p" → 1080/2160
//   - isHlsUrl(url)        — true if URL is clearly HLS (.m3u8 or /playlist)
//   - isVideoFileUrl(url)  — true if URL is clearly MP4/MKV
//   - parseSize(size)      — "1.5GB" → bytes
//   - extractFilename(url) — last path segment (for metadata parsing)
//   - buildStreamResults(params) — converts provider streams to Source result format
//   - callNuvioProvider(path, params) — loads + calls provider with timeout
//
// buildStreamResults returns ORIGINAL stream URLs (not /proxy URLs) with meta
// flags (nuvioProvider, nuvioReferer, nuvioForceHls) that the NuvioExtractor
// reads to decide routing (/proxy vs direct vs requestHeaders).
// This follows the same pattern as HiAnime/AnimeKai sources.

import { createRequire } from 'module';
import { Format } from '../types.js';
import { findCountryCodes } from '../utils/index.js';
// Task 337 (run-10, confirmed medium scraper-content-fetch-rungs-egress-policy-parity):
// the liveness probe rungs (plain filterDeadStreams, hlsProbePlaylist walk and
// the segment byte-fetch) fetch UPSTREAM-RESOLVED URLs with zero egress policy
// (run-10 loopback fixture T1-T8 fetched private targets here). Every probe
// fetch rides the shared guarded-probe helper; an EGRESS_PRIVATE refusal is a
// VERDICT (drop the card) — never the keep-on-network-error path.
import { guardedProbeFetch, assertPublicProbeUrl, isPublicHttpUrl } from '../utils/guardedProbe.cjs';

export function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('4k') || s.includes('2160')) return 2160;
  // Only match quality patterns like "1080p", "720p" — NOT bare 4-digit
  // numbers like "2008" (years) that appear in titles.
  const m = s.match(/(\d{3,4})p/);
  return m ? parseInt(m[1]) : undefined;
}

export function isHlsUrl(url) {
  const p = url.pathname.toLowerCase();
  return p.endsWith('.m3u8') || p.includes('.m3u8') || p.includes('/m3u8/') || p.includes('/playlist');
}

export function isVideoFileUrl(url) {
  const p = url.pathname.toLowerCase();
  return p.endsWith('.mp4') || p.endsWith('.mkv') || p.endsWith('.webm') || p.endsWith('.avi') || p.endsWith('.mov');
}

export function parseSize(size) {
  if (!size || typeof size !== 'string') return undefined;
  const m = size.match(/([\d.]+)\s*(GB|MB|TB)/i);
  if (!m) return undefined;
  const num = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === 'GB') return Math.round(num * 1024 * 1024 * 1024);
  if (unit === 'MB') return Math.round(num * 1024 * 1024);
  if (unit === 'TB') return Math.round(num * 1024 * 1024 * 1024 * 1024);
  return undefined;
}

// ─── Audio track metadata (API `audioTracks` field) ───
// Providers such as api.framextv.tech attach optional per-source audio
// metadata: `audioTracks` (array of language names/codes, a comma-separated
// string, an array of objects, or null) and `hasMultipleAudio` (boolean).
// These feed the language-flag system: buildStreamResults turns them into
// meta.countryCodes, and StreamResolver renders the "Audio: …" line with
// flags plus DUAL/MULTI special tags (parsed from the "Dual Audio …"
// title marker appended by the source wrappers).

// Lowercase alias → canonical display name. Canonical names intentionally
// match src/utils/language.js so findCountryCodes() maps them to codes.
const AUDIO_LANG_ALIASES = {
  english: 'English', en: 'English', eng: 'English',
  hindi: 'Hindi', hi: 'Hindi', hin: 'Hindi',
  japanese: 'Japanese', ja: 'Japanese', jpn: 'Japanese', jp: 'Japanese',
  korean: 'Korean', ko: 'Korean', kor: 'Korean',
  tamil: 'Tamil', ta: 'Tamil', tam: 'Tamil',
  telugu: 'Telugu', te: 'Telugu', tel: 'Telugu',
  malayalam: 'Malayalam', ml: 'Malayalam', mal: 'Malayalam',
  punjabi: 'Punjabi', pa: 'Punjabi', pan: 'Punjabi',
  bengali: 'Bengali', bn: 'Bengali', ben: 'Bengali',
  marathi: 'Marathi', mr: 'Marathi', mar: 'Marathi',
  gujarati: 'Gujarati', gu: 'Gujarati', guj: 'Gujarati',
  kannada: 'Kannada', kn: 'Kannada', kan: 'Kannada',
  spanish: 'Spanish', es: 'Spanish', spa: 'Spanish',
  french: 'French', fr: 'French', fra: 'French',
  german: 'German', de: 'German', ger: 'German',
  italian: 'Italian', it: 'Italian', ita: 'Italian',
  portuguese: 'Portuguese', pt: 'Portuguese', por: 'Portuguese',
  russian: 'Russian', ru: 'Russian', rus: 'Russian',
  arabic: 'Arabic', ar: 'Arabic', ara: 'Arabic',
  chinese: 'Chinese', mandarin: 'Chinese', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese',
  cantonese: 'Cantonese', yue: 'Cantonese',
  turkish: 'Turkish', tr: 'Turkish', tur: 'Turkish',
  indonesian: 'Indonesian', id: 'Indonesian', ind: 'Indonesian',
  thai: 'Thai', th: 'Thai', tha: 'Thai',
  vietnamese: 'Vietnamese', vi: 'Vietnamese', vie: 'Vietnamese',
  filipino: 'Filipino', tagalog: 'Filipino', fil: 'Filipino', tl: 'Filipino',
  persian: 'Persian', farsi: 'Persian', fa: 'Persian', fas: 'Persian',
  hebrew: 'Hebrew', he: 'Hebrew', heb: 'Hebrew',
  polish: 'Polish', pl: 'Polish', pol: 'Polish',
  dutch: 'Dutch', nl: 'Dutch', nld: 'Dutch',
  ukrainian: 'Ukrainian', uk: 'Ukrainian', ukr: 'Ukrainian',
  urdu: 'Urdu', ur: 'Urdu',
  nepali: 'Nepali', ne: 'Nepali',
};

/**
 * Normalize a provider's raw `audioTracks` value into an array of canonical
 * language display names (deduped, capped at 6).
 *
 * Accepted shapes (defensive — the field is sparsely populated and its exact
 * shape varies by provider backend):
 *   null / undefined / ''          → []
 *   "Hindi,English"                → ['Hindi', 'English']
 *   ["Hindi", "en"]                → ['Hindi', 'English']
 *   [{ language: "Hindi" }, …]     → ['Hindi', …]
 *   '["Hindi","English"]' (JSON)   → ['Hindi', 'English']
 * Unknown language names are Title-Cased and passed through so the display
 * label still shows something sensible.
 */
export function normalizeAudioTracks(raw) {
  if (!raw) return [];
  let list = raw;
  if (typeof list === 'string') {
    const s = list.trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try { list = JSON.parse(s); } catch { list = [s]; }
    } else {
      list = s.split(/\s*[,+/&;|]\s*|\s+and\s+/i);
    }
  }
  if (!Array.isArray(list)) return [];

  const out = [];
  const seen = new Set();
  for (const item of list) {
    let name = '';
    if (typeof item === 'string') name = item;
    else if (item && typeof item === 'object') {
      name = item.language || item.lang || item.name || item.label || item.title
        || item.code || item.iso639_1 || item.iso639 || '';
    } else {
      continue;
    }
    name = String(name).trim().toLowerCase().replace(/[\[\]"]/g, '');
    if (!name || ['null', 'undefined', 'unknown', 'original', 'none', 'default'].includes(name)) continue;
    const canonical = AUDIO_LANG_ALIASES[name] || name.replace(/\b\w/g, (c) => c.toUpperCase());
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
    if (out.length >= 6) break; // sanity cap
  }
  return out;
}

/**
 * Build the dual-audio display label from normalized audio tracks.
 *   2 tracks                  → "Dual Audio (Hindi + English)"  (parses to DUAL tag)
 *   3+ tracks                 → "Multi Audio (Hindi + English + Tamil)" (parses to MULTI)
 *   1 track                   → "Hindi"
 *   0 tracks + hasMultipleAudio → "Dual Audio" (flag without a track list)
 *   nothing                   → null (caller falls back to its default marker)
 */
export function buildAudioLabel(tracks, hasMultipleAudio) {
  const list = Array.isArray(tracks) ? tracks : normalizeAudioTracks(tracks);
  if (list.length >= 2) {
    const kind = list.length === 2 ? 'Dual' : 'Multi';
    return `${kind} Audio (${list.slice(0, 4).join(' + ')})`;
  }
  if (list.length === 1) return list[0];
  if (hasMultipleAudio === true) return 'Dual Audio';
  return null;
}

export function extractFilename(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 0) return '';
  const last = parts[parts.length - 1];
  // If the last segment has no extension and looks like a hash, try previous segment
  if (!last.includes('.') && /^[a-zA-Z0-9_-]{20,}$/.test(last) && parts.length > 1) {
    return parts[parts.length - 2] || '';
  }
  return last;
}

/**
 * Clean a filename for display — removes hash-like strings, long random IDs,
 * and technical suffixes that clutter the stream title.
 *
 * Examples:
 *   "ADGPM2IzbD60Hu_XUAZoxoFP..." (googleusercontent hash) → ""
 *   "Pub-35214751cbf1431ba7b6d74f519e61d2.r2.dev_..." → ""
 *   "index-s2160p-v1-a1.m3u8" → "" (technical playlist index)
 *   "Dune.Part.Two.2024.1080p.AMZN.WEB-DL.DUAL.DDP5.1.ESubs.mkv" → kept (has metadata)
 *
 * The original filename is still used for enrichMeta parsing (quality, codec, etc.)
 * — this function only cleans the display title.
 */
export function cleanFilenameForDisplay(filename) {
  if (!filename || typeof filename !== 'string') return '';
  // Remove query string if present
  const f = filename.split('?')[0].split('#')[0];

  // If it's too short to be a real filename (< 3 chars) → empty
  // This filters out URL path segments like "p" (from /playlist/p/),
  // "v" (from /v/), "e" (from /e/), etc.
  if (f.length < 3) return '';

  // If it's a hash-like string (no dots, all alphanumeric, >20 chars) → empty
  // e.g. "ADGPM2IzbD60Hu_XUAZoxoFP..."
  if (/^[a-zA-Z0-9_-]{20,}$/.test(f)) return '';

  // If it starts with a hash prefix like "Pub-35214751cbf1431ba7b6d74f519e61d2"
  // → empty (Cloudflare R2 bucket ID)
  if (/^pub-[a-f0-9]{20,}/i.test(f)) return '';

  // If it's a technical playlist index like "index-s2160p-v1-a1.m3u8" → empty
  // (the quality info is already parsed by enrichMeta and shown on Line 2)
  if (/^index-s\d+p-/i.test(f)) return '';

  // If it's a "master.m3u8" or similar generic playlist/stream name → empty
  if (/^(master|playlist|index|hls|stream|video|play|watch|embed|api|proxy|content|uc|file|download)\.(m3u8|mp4|mkv|ts)$/i.test(f)) return '';

  // If it's a bare path segment like "hls", "playlist", "stream" without extension
  // → empty (these are URL path segments, not filenames)
  if (/^(hls|playlist|stream|video|play|watch|embed|api|proxy|content|uc|file|download|p|v|e)$/i.test(f)) return '';

  // If it's a download.aspx or api endpoint → empty
  if (/\.aspx$|\.php$/i.test(f)) return '';

  // If it's a "bulk" endpoint (dahmermovies p.111477.xyz/bulk) → empty
  if (f === 'bulk' || f.startsWith('bulk?')) return '';

  // If the base name (without extension) is a long hash-like string → empty
  // e.g. "ma9ylsUHLd1oEUKmveBRDzgXvby4MyCQsteH9ZA1O0g0XZIbx0AtmD0IuVuAbN64B7T05nUYhK2jGUqK9_4aLzGatRb1WfVZMOGqdJ9hid36lg5MVVjVMnn.m3u8"
  // → empty (VidEasy URLs from moon.ironwallnet.net have hash-based filenames)
  const baseName = f.replace(/\.(m3u8|mp4|mkv|webm|avi|mov)$/i, '');
  if (baseName.length > 30 && /^[a-zA-Z0-9_-]+$/.test(baseName)) return '';

  // If it's a very long string with mostly random characters (>50% non-readable)
  // → empty. We check if it looks like a real filename (has dots, readable words)
  // vs a hash string (long alphanumeric with no readable words)
  if (f.length > 40) {
    // Count readable segments (separated by dots, at least 2 chars, has letters)
    const segments = f.split(/[._\-]/).filter(s => s.length >= 2 && /[a-z]/i.test(s) && !/^[a-f0-9]{8,}$/i.test(s));
    if (segments.length === 0) return '';
  }

  return f;
}

/**
 * Task 524 — the RELEASE-CHANNEL filename: the one guard both release-text
 * attach sites share (buildStreamResults below and enrichMeta's universal
 * fallback in StreamResolver — one law, no mirrors to drift). Returns the
 * decoded URL filename ONLY when it can honestly serve as release text:
 * a real name (passes the display junk guards), carrying a dot (release
 * grammar and file extensions are dot-separated — bare embed ids like
 * "tt123456" or "xa7m8uyjikuj" carry nothing parseable and stay the void),
 * and not a technical playlist/manifest name ("index_287.m3u8",
 * "chunklist.m3u8", "manifest.mpd" — the family the display cleaner's
 * exact-match list cannot cover). Never displayed raw by the pipeline;
 * templates expose it via {stream.filename}.
 */
export function releaseChannelFilename(url) {
  let fn = '';
  try { fn = extractFilename(url) || ''; } catch { return ''; }
  if (!fn) return '';
  try { fn = decodeURIComponent(fn); } catch { /* keep raw */ }
  if (!fn.includes('.') || !cleanFilenameForDisplay(fn)) return '';
  // Technical playlist/manifest shapes — index_287.m3u8, index-s2160p-v1-a1.m3u8,
  // chunklist_b.m3u8, manifest.mpd… (underscore is a WORD char, so a \b after
  // the token would never match "index_…" — the explicit [a-z0-9_.-]* run and
  // the m3u8/mpd/ts suffix carry the shape instead; real movie files (.mkv/.mp4)
  // never match this family, so "Dash.2026.1080p.mkv" keeps its channel).
  if (/^(?:index|chunklist|master|playlist|variant|hls|segments?|rail|stream|dash|manifest)[a-z0-9_.-]*\.(?:m3u8|mpd|ts)$/i.test(fn)) return '';
  return String(fn).slice(0, 300);
}

/**
 * Convert Nuvio provider streams to PhoeniX Source result format.
 *
 * Returns ORIGINAL stream URLs (not /proxy URLs) with meta flags that the
 * NuvioExtractor reads to decide routing:
 *   - meta.nuvioProvider  — true (marks this as a Nuvio stream)
 *   - meta.nuvioReferer   — Referer to send (if any)
 *   - meta.nuvioForceHls   — true if URL is ambiguous (use forceHls=1)
 *   - meta.nuvioUserAgent — User-Agent to send (if any)
 *
 * The NuvioExtractor handles the actual /proxy routing, following the same
 * pattern as HiAnime/AnimeKai extractors.
 *
 * @param {Object} params
 * @param {Array}  params.streams      — Raw provider stream objects
 * @param {string} params.title        — Base title (movie name + year/season-ep)
 * @param {string} params.sourceId     — Source ID (e.g. 'hindmoviez')
 * @param {string} params.sourceLabel  — Source label (e.g. 'HindMoviez')
 * @param {Array}  params.countryCodes — Default country codes for the source
 * @param {Object} params.ctx          — Request context (unused but kept for consistency)
 * @returns {Array} — Source result objects { url, format, meta }
 */
// Task 498 — staticCountryCodes (default false): the caller declares its
// countryCodes PARAM to be the SITE's content profile (the [multi, hi, en]
// dual-audio defaults class) rather than per-title measured audio. The meta
// then carries staticAudioFace: true and StreamResolver §10's REPLACE branch
// swaps the profile extras for the release text's real language tokens when
// any exist (the global real-formats law — owner: "not hardcoded formats for
// any of the sources"). Callers whose param IS measured per-title data
// (Cineby's TMDB original_language) must NOT set it — measured wins.
export function buildStreamResults({ streams, title, sourceId, sourceLabel, countryCodes, staticCountryCodes = false, ctx: _ctx }) {
  const results = [];

  for (const s of (streams || [])) {
    if (!s || !s.url || typeof s.url !== 'string') continue;
    if (!s.url.startsWith('http')) continue;

    let url;
    try { url = new URL(s.url); } catch { continue; }

    // Task 343 (run-13 finding ⑧): the wrapper SHIP BOUNDARY. A stream URL
    // that is not a public http(s) URL must not cross this boundary carrying
    // nuvioProvider=true — the trust flag the NuvioExtractor reads to route
    // the card DIRECT to the player (loopback: a private-URL stream shipped
    // with the flag set). Refusal is fail-closed: the stream is DROPPED.
    // (Every server-side post-ship dial face is egress-guarded — the run-13
    // verifier's settled boundary — so this gate closes the realized class:
    // client-dialed playback spoofing.)
    try { assertPublicProbeUrl(url.href); } catch { continue; }

    const referer = s.headers?.Referer || s.headers?.referer || '';
    const userAgent = s.headers?.['User-Agent'] || s.headers?.['user-agent'] || '';
    // Origin header (e.g. Stellar: workers CDNs reject requests without
    // Origin: https://stellar.gdn). NuvioExtractor turns this into an
    // origin= param on /proxy URLs; src/index.js /proxy sends it upstream
    // and propagates it onto every rewritten m3u8 URL.
    const origin = s.headers?.Origin || s.headers?.origin || '';
    // Task 319 fix2: febbox/ShowBox-class sources ship a session cookie (the
    // shegu gate flaps between 206 and 403 for the same sign — the player's
    // request must always carry the session; Aether's transport contract).
    const cookie = s.headers?.Cookie || s.headers?.cookie || '';
    const hls = isHlsUrl(url);
    const videoFile = isVideoFileUrl(url);
    const filename = extractFilename(url);
    // Task 48: atlantic's CDN endpoints (/m3u8-proxy, /cdn-m3u8) are technical
    // proxy-route names, not filenames — they would surface as display clutter
    // ("— m3u8-proxy") in the card title. Treat them as empty.
    const displayFilename = /^(m3u8-proxy|cdn-m3u8)$/i.test(filename) ? '' : cleanFilenameForDisplay(filename);

    // Build a rich title for enrichMeta parsing — include raw filename which
    // often contains quality/codec/sourceType/audio info (e.g.
    // "Dune.Part.Two.2024.1080p.AMZN.WEB-DL.DUAL.DDP5.1.ESubs.mkv")
    // For DISPLAY, use the cleaned filename (without hash strings, technical
    // playlist indices, etc.) to avoid clutter in the stream title.
    const streamTitle = s.title || s.quality || '';
    const titleParts = [title];
    if (streamTitle) titleParts.push(streamTitle);
    if (displayFilename && displayFilename !== streamTitle) titleParts.push(displayFilename);
    const richTitle = titleParts.join(' — ');

    // For metadata parsing, use the raw filename (may contain quality/codec info
    // even if it's too cluttered for display)
    const metaFilename = filename;

    // Language flags — meta.countryCodes feed StreamResolver's "Audio:" line
    // and flag rendering. When the API reports explicit audio tracks for this
    // stream, they are the authoritative audio and OVERRIDE the source-level
    // defaults (which are just 'multi' + language guesses for the whole
    // source). Otherwise fall back to the previous behavior: source defaults
    // + languages found by name in the stream title/filename.
    const audioTracks = normalizeAudioTracks(s.audioTracks);
    const allCountryCodes = audioTracks.length > 0
      ? [...new Set(['multi', ...findCountryCodes(audioTracks.join(' '))])]
      : [...new Set([...(countryCodes || []), ...findCountryCodes(streamTitle + ' ' + s.name + ' ' + filename)])];
    const height = parseHeight(s.quality) || parseHeight(s.title) || parseHeight(filename);
    const fileSize = parseSize(s.size);
    // Task 524: the release-channel filename — computed ONCE per card (the
    // meta spread below must not call the guard twice); '' when the scraper
    // already provided releaseName or the URL filename is junk.
    const releaseChannel = !s.releaseName ? releaseChannelFilename(url) : '';

    // Build meta with Nuvio flags for NuvioExtractor
    //
    // IMPORTANT: Some CDN hosts return 403 when a Referer header is sent.
    // pixeldrain.com is one — it's a direct-play CDN that should be accessed
    // WITHOUT a Referer. We skip nuvioReferer for these hosts so they go
    // through DirectStream instead of /proxy.
    // googleusercontent.com is also direct-play (GDrive CDN) — it doesn't
    // need a Referer and the NuvioExtractor routes it through /range-proxy
    // (which doesn't send Referer anyway).
    // *.vimeos.zip AND *.vimeos.net (vidsrc-family CDN, backs speedracelight
    // "m4uhd"/"lamovie" server streams — cineby Task 40 verified vimeos.net:
    // live 403 on ANY request carrying Referer: vidking.net, 200 #EXTM3U with
    // no Referer — same inverted gate as vimeos.zip) has an INVERTED hotlink
    // gate: skipping Referer routes it as direct HLS — plays clean.
    // fetch.nexabloom.top / *.vyrnex.top (megaplay.buzz anime CDN since the
    // 2026-09 encrypted-sources change) hard-403 ALL DATACENTER IPs —
    // /proxy would fetch from THIS server and always 403. Skipping Referer
    // routes them as direct HLS so the PLAYER's residential IP fetches them.
    // Task 623: cdndirector.dailymotion.com joins this class — MEASURED: the
    // animecube DM manifests now 403 EVERY datacenter egress (sandbox AND
    // Render rawfetch, fresh-minted sec tokens, full cookie-jar session,
    // all referer shapes — the site's own player only works because it
    // fetches from the user's residential IP). /proxy would fetch from
    // THIS server and always 403; skipping Referer routes the master as
    // direct HLS so the PLAYER's residential IP fetches it.
    const NO_REFERER_HOSTS = /pixeldrain\.(com|dev)|fastdlserver\.site|googleusercontent\.com|vimeos\.(zip|net)|nexabloom\.top|vyrnex\.top|cdndirector\.dailymotion\.com/i;
    const skipReferer = NO_REFERER_HOSTS.test(url.hostname);

    const meta = {
      countryCodes: allCountryCodes,
    // Task 498 — the static-face declaration rides ONLY on the fallback face
    // (explicit audioTracks = measured audio = law layer 1 — never marked).
    ...(staticCountryCodes === true && audioTracks.length === 0 && { staticAudioFace: true }),
    // Task 372: relay the source's own track-family stamps onto meta — the
    // formatter's pvTrackList maps the string[] language-name shape to
    // {lang} objects, so {stream.audioTracks::each} and friends POPULATE on
    // real cards (the stamps used to be burned into countryCodes only).
    ...(audioTracks.length > 0 && { audioTracks }),
    ...(Array.isArray(s.subtitleTracks) && s.subtitleTracks.length > 0 && { subtitleTracks: s.subtitleTracks }),
      title: richTitle,
      sourceId,
      sourceLabel,
      ...(height && { height }),
      ...(fileSize && { bytes: fileSize }),
      // Nuvio-specific flags read by NuvioExtractor
      nuvioProvider: true,
      // Task 110: source-asserted "this URL plays DIRECT — never wrap it in
      // the StreamResolver needsProxy hop" (castle: img1.*.com CDN hosts
      // verified 200 with ANY headers from a datacenter IP, while the
      // resolver's generic img1\. pattern exists for RiveStream's
      // connection-reset Citadel class — same hostname shape, different
      // behavior; proxying castle's 1200+ segment playlists through Render
      // would burn bandwidth for no benefit).
      ...(s.directPreferred === true && { directPreferred: true }),
      ...(referer && !skipReferer && { nuvioReferer: referer }),
      ...(userAgent && { nuvioUserAgent: userAgent }),
      ...(origin && { nuvioOrigin: origin }),
      ...(cookie && { nuvioCookie: cookie }),
      // forceHls=true when URL is ambiguous (not clearly HLS, not clearly MP4)
      // and requires a Referer — the proxy will do a HEAD check to determine
      // if the response is HLS or a video file
      ...(referer && !skipReferer && !hls && !videoFile && { nuvioForceHls: true }),
      // Task 285b: providers that mine a release filename from their upstream
      // API (playimdb's api.php file_name) attach it as stream.releaseName —
      // the parse-only channel enrichMeta reads for codec/sourceType/audio/
      // group grammar (same field hub_extractor sets). Never displayed raw.
      ...(typeof s.releaseName === 'string' && s.releaseName && { releaseName: s.releaseName }),
      // Task 524 — THE URL-FILENAME RELEASE CHANNEL (the scraper-provided
      // releaseName above always wins). metaFilename was computed below-line
      // since Task 118 with the comment "for metadata parsing, use the raw
      // filename" and then DROPPED — the dead variable meant the release
      // grammar the stream URL's own file carries (hubcloud/driveseed/gdrive
      // direct files: "…Moana.2026.2160p.REMASTERED.HYBRID….mkv") never
      // reached enrichMeta's §8c battery, §8e badges, §12 PTT or the
      // formatter's {stream.filename~…} regex channel for any of the 44
      // buildStreamResults callers whose scrapers didn't attach releaseName
      // (measured on production 1.9.324: 15 of 21 card-delivering sources
      // carried neither channel). releaseChannelFilename is the ONE guard
      // shared with enrichMeta's universal fallback — hash/technical/playlist
      // and bare-id names stay the honest void, nothing invented, same 300
      // cap, same parse-only contract Task 505 established.
      ...(!s.releaseName && releaseChannel
        ? { releaseName: releaseChannel }
        : {}),
      // Pass through subtitles from raw stream objects. Many nuvio scrapers
      // (cineby, castle, 1embed, anikototv, animesalt, animesuge, animeworld,
      // anineko, etc.) return subtitle URLs in their stream objects but this
      // was previously dropped. StreamResolver reads meta.subtitles and
      // attaches them to the final Stremio stream output.
      // Format: [{ id, url, lang }] — Stremio standard.
      // r14 wave-2 (R14-12, confirmed: subtitle URLs ship unasserted): the
      // scraper→wrapper boundary adopted every s.subtitles[].url VERBATIM —
      // an upstream-shaped track URL (relative, non-http, private/loopback
      // host) rode straight onto the player-facing card with no policy, the
      // same adoption-time class the Task-343 ship gate closed for stream
      // URLs. Name-policy assert (pure sync — zero added latency): only
      // public http(s) absolute URLs ship; anything else drops THAT track
      // (fail-closed) and never the card.
      ...((Array.isArray(s.subtitles) && s.subtitles.length > 0) && {
        subtitles: s.subtitles
          .map(sub => {
            if (!sub || !sub.url) return null;
            try {
              if (!isPublicHttpUrl(new URL(String(sub.url)))) return null;
            } catch { return null; }
            const subId = sub.id || sub.srclang || sub.language || sub.lang || 'en';
            const subLang = sub.lang || sub.language || sub.srclang || sub.label || 'en';
            return {
              id: typeof subId === 'string' ? subId.slice(0, 8) : String(subId).slice(0, 8),
              url: sub.url,
              lang: typeof subLang === 'string' ? subLang : String(subLang),
            };
          })
          .filter(Boolean),
      }),
    };

    // Return original URL with format hint — NuvioExtractor handles routing
    results.push({
      url,
      format: hls ? Format.hls : (videoFile ? Format.mp4 : Format.unknown),
      meta,
    });
  }

  return results;
}

/**
 * Retry-on-empty wrapper for flaky scrapers (Task 38).
 *
 * Production evidence: uhdmovies/bollyflix/stellar/stellarrip resolve fine in
 * isolation MOST of the time, but transient upstream windows (gateway flakes,
 * PoW/availability flickers) produce empty results that then poison the
 * per-source 60s negative cache — the user sees nothing for a minute.
 * A single bounded retry inside the wrapper absorbs those windows.
 *
 * A non-array result (race-cap timeout sentinel `null`) is propagated
 * immediately — the caller's timeout already fired, retrying is pointless.
 * The retry only happens while elapsed < maxTotalMs/2 so attempt 2 always has
 * at least half the budget; the caller's outer race still bounds the worst case.
 */
export async function withRetryOnEmpty(fn, { attempts = 2, maxTotalMs = 12000, backoffMs = 400, tag = 'nuvio' } = {}) {
  const t0 = Date.now();
  let last = [];
  for (let i = 0; i < attempts; i++) {
    if (i > 0 && Date.now() - t0 >= maxTotalMs) break;
    // Task 49: network-level THROWS ("fetch failed", DNS/socket hiccups — the
    // Render 0.1-CPU storm class documented in Task 48 fix2) used to escape
    // this helper uncaught, zeroing the whole run with NO retry. Production
    // evidence: [4khdhub] getStreams error: fetch failed → 0 streams until the
    // user refreshed 4-5 times. A throw now behaves exactly like an empty
    // result so the existing retry/backoff logic applies.
    let r;
    let threw = false;
    try {
      r = await fn();
    } catch (e) {
      threw = true;
      console.log(`[${tag}] attempt ${i + 1}/${attempts} threw: ${e?.message || e}`);
    }
    if (!threw) {
      if (!Array.isArray(r)) return r; // timeout sentinel or unexpected shape
      if (r.length > 0) return r;
      last = r;
    }
    if (i < attempts - 1 && Date.now() - t0 < maxTotalMs / 2) {
      console.log(`[${tag}] empty resolve (attempt ${i + 1}/${attempts}), retrying`);
      await new Promise(rr => setTimeout(rr, backoffMs));
    } else break;
  }
  return last;
}

export async function callNuvioProvider(providerPath, { tmdbId, mediaType, season, episode, timeoutMs = 25000 }) {
  const require_ = createRequire(providerPath);

  // NOTE: Do NOT delete require_.cache here. Clearing the cache forces a
  // module reload on every call, which breaks obfuscated scrapers (videasy,
  // animezey, etc.) that have initialization side effects or dynamic imports
  // that don't complete properly on reload. The module code doesn't change
  // between requests, so caching is safe and improves performance.

  let provider;
  try {
    provider = require_(providerPath);
  } catch (e) {
    console.error(`[nuvio] failed to load provider ${providerPath}: ${e?.message || e}`);
    return [];
  }
  if (!provider || typeof provider.getStreams !== 'function') return [];

  try {
    const streams = await Promise.race([
      provider.getStreams(tmdbId, mediaType, season, episode),
      new Promise(r => setTimeout(() => r(null), timeoutMs)),
    ]);
    return Array.isArray(streams) ? streams : [];
  } catch (e) {
    console.error(`[nuvio] getStreams error: ${e?.message || e}`);
    return [];
  }
}

// ── Task 324: definitive-death URL memo (shared by both liveness gates) ─────
// A URL that answered a DEFINITIVE 404/410/5xx to a probe is dead and its
// verdict is remembered briefly so the fail-open paths (budget-starved SKIP,
// contended-probe abort→keep) can never resurrect it on this title's next
// round within the TTL (measured prod leak 2026-10-24: round-3 shipped 4
// dead DesiFlix cards through both leaks while /debug honest-zeroed).
// URL-KEYED BY DESIGN, not host-keyed: the decay family decays PER-PLAYLIST
// while the same host serves healthy titles (measured: lit.cheaptruckrepairs
// Obsession 4K segments 502 while its Dune 2 4K segments return real fMP4 —
// a host memo would falsely drop the healthy title). 10min TTL self-heals.
// Never fed by abort/ip-class/html-gate/'not-m3u8' verdicts — not proof of death.
const deadUrlMemo = new Map(); // url → expiresAt (ms)
const DEAD_URL_TTL_MS = 10 * 60_000;
function markUrlDead(url) {
  if (typeof url === 'string' && url.startsWith('http')) {
    // Task 621 audit (run-16, L3): FIFO cap on insert — the memo only lazy-
    // deleted on read, so a churn of dead URLs grew the map unbounded.
    while (deadUrlMemo.size >= 500) deadUrlMemo.delete(deadUrlMemo.keys().next().value);
    deadUrlMemo.set(url, Date.now() + DEAD_URL_TTL_MS);
  }
}
function isUrlMemoDead(url) {
  if (typeof url !== 'string') return false;
  const until = deadUrlMemo.get(url);
  if (!until) return false;
  if (Date.now() > until) { deadUrlMemo.delete(url); return false; }
  return true;
}

// ──────────── Task 355 (run-14 wave 3, R14-16): transport-safe probe headers ────────────
// The probe faces below used to spread the scraper's s.headers VERBATIM onto
// server-dialed probes — any credential-shaped header (the febbox ui= Cookie
// class, Authorization) or connection-steering header (Host/Connection/
// Transfer-Encoding) rode the dial, and the HLS walk's variant/segment hops
// are upstream-BODY-driven (hlsFirstSegmentUrl resolves playlist content),
// so a credential keyed for the playlist host could ride to ANY cross-host
// the playlist names (the R14-09 cinecat probe-exfil class, generalized).
// Probes now send ONLY a transport-safe allowlist (the R14-09 pattern,
// third repeat of the one-pattern-wins doctrine): User-Agent/Referer/Origin/
// Accept pass through (the measured CDN gates — stellar Origin, pixeldrain
// no-referer routing is a CARD-level decision, not a probe one), everything
// else — every credential and connection header — is dropped; values capped.
// Verdict honesty holds: the HLS faces already keep on ip-class 401/403/429,
// filterDeadStreams callers declare ipClassStatuses where their CDNs gate
// probes, and none of the six liveness callers attach credentials today
// (measured 2026-10-25). Aether's shegu gate-1 cookie probe (Aether.js
// validateShegu) is its own documented contract face and does NOT route
// through here — it stays exactly as shipped.
const PROBE_HEADER_ALLOW = /^(user-agent|referer|origin|accept)$/i;
const PROBE_HEADER_VALUE_CAP = 512;
function transportSafeProbeHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (!PROBE_HEADER_ALLOW.test(k)) continue;
    const val = Array.isArray(v) ? String(v[0] ?? '') : String(v ?? '');
    if (!val || val.length > PROBE_HEADER_VALUE_CAP) continue;
    out[k] = val;
  }
  return out;
}

/**
 * Liveness gate for streams whose playback is server-proxied (/proxy).
 * Probes each raw upstream URL with the stream's own headers and drops
 * streams that would guaranteed-error at play:
 *   - HTTP 4xx/5xx (403 hotlink gates, 401 JS-cookie challenges, 404 dead)
 *   - 200 + text/html (Cloudflare "Just a moment" pages, download pages)
 * Server-side probing is ACCURATE for proxied streams because the /proxy
 * fetches the upstream from this same server at play time.
 * Only apply to proxied sources — direct-URL streams play from the PLAYER's
 * IP, where a server-side verdict would be wrong.
 *
 * @param {Array}  streams — raw provider stream objects ({url, headers, ...})
 * @param {Object} opts    — { timeoutMs = 8000 }
 * @returns {Promise<Array>} — the subset of streams that answered with real content
 */
export async function filterDeadStreams(streams, { timeoutMs = 8000, dropOnNetworkError = true, ipClassStatuses = [], budgetMs = Infinity } = {}) {
  // Task 324 DEFINITIVE-DEATH HOST MEMO: a host that answered a DEFINITIVE
  // 404/410/5xx to a probe is dead for EVERY title it serves (the herokuapp
  // "No such app" class — measured: 100% of DesiFlix inventory on one deleted
  // Heroku app). Remember it briefly so the two fail-open paths — the
  // budget-starved SKIP below and the abort→keep on a contended probe — can
  // never ship its guaranteed-dead cards (measured prod leak 2026-10-24:
  // round-3 shipped 4 dead DesiFlix cards through both leaks while /debug
  // honest-zeroed). 10min TTL self-heals when the host revives. NEVER fed by
  // abort/ip-class/html-gate verdicts — those are not proof of death.
  const afford = Number.isFinite(budgetMs) ? budgetMs - 500 : Infinity;
  if (afford < 1500) {
    const survivors = (streams || []).filter((s) => {
      if (!s?.url || typeof s.url !== 'string' || !s.url.startsWith('http')) return true;
      if (isUrlMemoDead(s.url)) { console.log(`[liveness] memo-dead drop (skip window) ${new URL(s.url).hostname}`); return false; }
      return true;
    });
    if (survivors.length < (streams || []).length) console.log(`[liveness] skip-window memo dropped ${(streams || []).length - survivors.length} memo-dead stream(s)`);
    console.log(`[liveness] skip (budget ${Math.round(afford)}ms < 1.5s floor — fail-open)`);
    return survivors;
  }
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const checked = await Promise.all((streams || []).map(async (s) => {
    if (!s?.url || typeof s.url !== 'string' || !s.url.startsWith('http')) return null;
    let host = '(bad-url)';
    try { host = new URL(s.url).hostname; } catch { return null; }
    try {
      const res = await guardedProbeFetch(s.url, {
        headers: { 'User-Agent': UA, Range: 'bytes=0-1023', ...transportSafeProbeHeaders(s.headers) }, // Task 355 R14-16: was ...(s.headers || {}) verbatim
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ct = res.headers.get('content-type') || '';
      // Task 189: only headers/status are consumed — cancel the body so the
      // undici socket returns to the pool immediately. A probe that leaves
      // its body unread pins the connection until GC finalizes the Response,
      // starving the pool under merged-resolve bursts (40+ sources x N cards).
      try { res.body?.cancel().catch(() => {}); } catch {}
      if (!res.ok) {
        // ipClassStatuses (Task 71): caller-declared "this upstream gates
        // datacenter probes with these statuses but serves device IPs" —
        // same doctrine as the Task 65 tarpit exemption (dropOnNetworkError
        // false) and the gate's lh3/nexabloom 'unknown' verdicts. A 401/403
        // from an IP-class CDN is NOT proof the player cannot play it.
        if (ipClassStatuses.includes(res.status)) {
          console.log(`[liveness] keep ${res.status} (ip-class) ${host}${new URL(s.url).pathname.slice(0, 30)}`);
          return s;
        }
        // Task 324: definitive 404/410/5xx → memoize THIS url (the herokuapp
        // "No such app" class answers 404 for every re-roll within the TTL)
        if (res.status === 404 || res.status === 410 || res.status >= 500) markUrlDead(s.url);
        console.log(`[liveness] drop ${res.status} ${host}${new URL(s.url).pathname.slice(0, 30)}`);
        return null;
      }
      if (/text\/html/i.test(ct)) {
        console.log(`[liveness] drop HTML gate ${host}${new URL(s.url).pathname.slice(0, 30)}`);
        return null;
      }
      return s;
    } catch (e) {
      // Task 337: an egress refusal is a VERDICT (the URL is private-shaped —
      // the card must not ship), never the keep-on-network-error path.
      if (e?.code === 'EGRESS_PRIVATE') {
        console.log(`[liveness] drop (egress-refused) ${host}`);
        return null;
      }
      // Task 38: under resolver concurrency (Render 0.1-CPU) these probes can
      // time out for streams that play fine from the player's own connection —
      // an abort/timeout is NOT proof of death. Callers that opt out keep the
      // stream on network errors; only definitive 4xx/5xx/HTML responses drop.
      // Default unchanged (true) for existing consumers (dahmermovies×2,
      // hindmoviez — do-not-touch byte-parity).
      // Task 324: EXCEPT when the host carries a fresh DEFINITIVE-death memo —
      // a prior probe already saw a real 404/410/5xx from it, so the abort
      // must not resurrect its guaranteed-dead cards (measured prod leak).
      if (dropOnNetworkError) {
        console.log(`[liveness] drop (${(e?.message || e).slice?.(0, 40) || 'error'}) ${host}`);
        return null;
      }
      if (isUrlMemoDead(s.url)) {
        console.log(`[liveness] memo-dead drop (probe aborted) ${host}`);
        return null;
      }
      console.log(`[liveness] keep (${(e?.message || e).slice?.(0, 40) || 'error'}) ${host}`);
      return s;
    }
  }));
  const kept = checked.filter(Boolean);
  const dropped = (streams || []).length - kept.length;
  if (dropped > 0) console.log(`[liveness] ${dropped} dead stream(s) dropped, ${kept.length} kept`);
  return kept;
}

// ─── Task 322: SEGMENT-LEVEL HLS playability gate ───────────────────────────
// The cheaptruckrepairs-class CDNs (FrameX/StreamXTV videasy/vidcore family)
// decay PARTIALLY: master playlist, variant playlists, init segment and AUDIO
// segments keep answering 200 while the VIDEO segment origin dies
// ("502 origin unavailable", measured 2026-10-24 on Obsession 2026 4K:
// video[0]/[100]/[300]/[628] = 502 while init/audio 200 — the player loads
// the manifest + duration, then hangs FOREVER on the first missing segment:
// the user-visible "FrameX reloads forever" failure). A master-only probe
// passes such streams; only a segment byte-fetch reveals the decay.
//
// Gate (per unique playlist URL, all streams concurrent):
//   1. GET the playlist (master or direct media playlist).
//      Status ≥400 → definitive death → drop. 200 + non-m3u8 body → drop.
//   2. If a master: resolve the FIRST variant URI (what players auto-select).
//   3. Resolve the first real segment URI (skip #-lines; #EXT-X-MAP is an
//      attribute line so it is skipped naturally — and the MAP/init is
//      exactly the part that STAYS alive while segments die).
//   4. Range-GET 2KB of the segment. Status ≥400 → drop. 200/206 → keep.
//      Network error / timeout → KEEP (dropOnNetworkError=false: a datacenter
//      probe timeout is not proof the player's residential IP fails — the
//      Task 38/65/71 doctrine). Segment bodies are NEVER content-type-judged:
//      this family serves real fMP4 under text/html (measured) — status only.
//
// Budget: master ≤3s + segment ≤3s per probe, streams probed concurrently,
// duplicate URLs probed once. Typical added latency ≈1-2s on a warm CDN
// (playlist answers in 50-1500ms, segment in 50-200ms); worst ≈6s. Callers
// run this OUTSIDE their provider race, inside the resolver's 35s window.
const HLS_LIVENESS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function hlsFirstSegmentUrl(playlistText, baseUrl) {
  if (typeof playlistText !== 'string' || !playlistText.includes('#EXTM3U')) return null;
  // Master → the first variant URI under #EXT-X-STREAM-INF (players default
  // to the top rendition; that is also what the user actually plays).
  const lines = playlistText.split(/\r?\n/).map(l => l.trim());
  let pool = lines;
  if (lines.some(l => l.startsWith('#EXT-X-STREAM-INF'))) {
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      for (let j = i + 1; j < lines.length; j++) {
        const t = lines[j];
        if (!t || t.startsWith('#')) continue;
        variants.push(t);
        break;
      }
    }
    if (variants.length) pool = variants;
  }
  // Media playlist → first non-comment URI that is not an #EXT-X-MAP ref.
  // (#EXT-X-MAP lines start with '#' so the filter below already skips them;
  // the explicit guard keeps it true even for map-as-separate-line styles.)
  for (const line of pool) {
    if (!line || line.startsWith('#')) continue;
    if (/^#EXT-X-MAP/i.test(line)) continue;
    try {
      return line.startsWith('http') ? line : new URL(line, baseUrl).href;
    } catch { return null; }
  }
  return null;
}

async function hlsProbePlaylist(url, headers, timeoutMs) {
  let res;
  try {
    res = await guardedProbeFetch(url, {
      headers: { 'User-Agent': HLS_LIVENESS_UA, Accept: '*/*', ...transportSafeProbeHeaders(headers) }, // Task 355 R14-16: was ...(headers || {}) verbatim
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // Task 337: egress refusal = definitive (private-shaped target) — dead,
    // not unproven; every other error keeps the unproven keep-contract.
    if (e?.code === 'EGRESS_PRIVATE') return { dead: true, why: 'egress-refused' };
    return { unproven: true, why: String(e?.message || e).slice(0, 40) };
  }
  try {
    if (!res.ok) {
      // 403/401/429 = the IP-class gate family (Task 71): datacenter probes
      // are gated while player IPs pass — NOT proof of death. 404/410/5xx
      // on a playlist = the Heroku-"No such-app"/dead-token class — dead.
      if ([401, 403, 429].includes(res.status)) return { unproven: true, why: `ip-class ${res.status}` };
      try { res.body?.cancel().catch(() => {}); } catch {}
      return { dead: true, why: `HTTP ${res.status}` };
    }
    const body = await readCappedProbeText(res, 256 * 1024);
    if (body === null) return { unproven: true, why: 'unreadable body' };
    if (!body.includes('#EXTM3U')) {
      // Full read + no playlist magic = the HTML gate / soft-decoy class.
      return { dead: true, why: 'not m3u8' };
    }
    return { dead: false, body };
  } catch (e) {
    return { unproven: true, why: String(e?.message || e).slice(0, 40) };
  }
}

// Bounded body read for probes (manifests can reach hundreds of KB on long
// VOD titles — Dune 2's 4K variant measured 138KB, Obsession's 90KB). We only
// need the HEAD of the document (first variant URI + first segment URI live
// in the first few KB), so we read up to capBytes and parse what we got —
// Task 324: the old version returned null when content-length exceeded the
// cap, which marked big-VOD playlists "unreadable" → unproven → kept → the
// segment decay passed unseen on exactly the long movies users play.
// Cancels the reader so the undici socket returns to the pool (Task 189).
async function readCappedProbeText(res, capBytes) {
  const reader = res.body?.getReader?.();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    while (total < capBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
      if (total > capBytes) break;
    }
  } catch { /* partial body still parseable */ }
  try { await reader.cancel().catch(() => {}); } catch {}
  return Buffer.concat(chunks).subarray(0, capBytes).toString('utf8');
}

/**
 * Segment-level liveness gate for DIRECT-shipped HLS streams (FrameX,
 * StreamXTV). See the block comment above for the failure class and contract.
 *
 * ADAPTIVE BUDGET (Task 322, live-measured): when the upstream sweep is slow
 * the wrapper's remaining window inside the resolver's 35s source cap can be
 * tiny — a fixed-timeout gate would push the source past the cap and cost it
 * EVERYTHING (worse than shipping an unprobed card). opts.budgetMs (the
 * wrapper's remaining window) shrinks per-fetch timeouts to fit and SKIPS the
 * gate entirely below a 2.5s floor — fail-open, never make things worse.
 *
 * @param {Array}  streams — raw provider stream objects ({url, headers, ...})
 * @param {Object} opts    — { timeoutMs = 3000 (max per fetch),
 *                           budgetMs = remaining wrapper window, maxProbes = 24,
 *                           unprovenDrops = false }
 * @returns {Promise<Array>} — the subset whose playlist AND first video
 *   segment answer with real bytes (or whose death could not be proven
 *   server-side — network errors keep the stream, Task 38 doctrine).
 *
 * Task 572 — unprovenDrops (opt-in, cinejoy only): a lane whose cards are
 * ALWAYS Referer-wrapped through the addon's own /proxy at playback (Nuvio
 * cannot send custom HLS headers) plays from THE SAME Render egress this
 * probe runs on — so an "unproven" verdict here (redirect-loop, connection
 * refused, unreadable body) is not ambiguous for that lane, it is a
 * GUARANTEED playback error (measured 2026-11-15: the nebula master
 * redirect-loops from Render, probe 'fetch failed' → card shipped → /proxy
 * 502 → the owner's playback-error screenshots). Callers that opt in drop
 * the unproven classes; ip-class answers (401/403/429 — possibly UA-keyed,
 * genuinely ambiguous) still keep. Default false preserves the Task-38
 * fail-open contract for every device-direct lane.
 */
export async function filterDeadHlsStreams(streams, { timeoutMs = 3000, budgetMs = Infinity, maxProbes = 24, unprovenDrops = false } = {}) {
  // ip-class answers stay ambiguous even under unprovenDrops (UA-keyed CF
  // gates can block the probe UA while the /proxy UA passes).
  const unprovenKeeps = (why) => !unprovenDrops || /^ip-class/.test(String(why));
  const list = (streams || []).filter(s => s?.url && typeof s.url === 'string' && s.url.startsWith('http'));
  if (list.length === 0) return streams || [];
  // Task 324: consult the definitive-death memo BEFORE probing — a host with
  // a fresh definitive 404/410/5xx verdict is dropped without spending the
  // budget (and cannot leak through the skip/abort paths below).
  const memoSurvivors = list.filter((s) => {
    if (isUrlMemoDead(s.url)) { console.log(`[hls-liveness] memo-dead drop ${new URL(s.url).hostname}`); return false; }
    return true;
  });
  if (memoSurvivors.length < list.length) console.log(`[hls-liveness] memo dropped ${list.length - memoSurvivors.length} memo-dead stream(s) pre-probe`);
  if (memoSurvivors.length === 0) return [];
  // The gate's worst wall ≈ 4 sequential fetches (master → variant → segment
  // + one 5xx retry) + 0.7s retry backoff. Shrink T to fit the budget; skip
  // the gate when the window cannot afford a RELIABLE probe. Floor 7s: below
  // it T would shrink under ~1.5s and the measured decay family (502 answers
  // in ~900ms, healthy segments ~100-500ms, slower under resolver load) can
  // no longer be separated from probe timeouts — half-probing produced
  // keep-on-timeout verdicts that shipped the exact dead card the gate
  // exists to drop (live-measured /stream round). Skipping = fail-open with
  // the pre-gate behavior; the next round (10min source ttl) re-probes.
  const afford2 = Number.isFinite(budgetMs) ? budgetMs - 500 : Infinity; // leave the caller its ship margin
  if (afford2 < 7000) {
    console.log(`[hls-liveness] skip (budget ${Math.round(afford2)}ms < 7s floor — fail-open)`);
    return memoSurvivors;
  }
  timeoutMs = Math.max(1200, Math.min(timeoutMs, Math.floor(afford2 / 4.5)));

  // Probe each UNIQUE playlist URL once (providers dedupe poorly).
  // Task 324: cap raised 12 → 24 — measured on a live Dune-2 round: a single
  // sweep returned 20 unique URLs; the old 12-cap left 8+ URLs UNPROBED and
  // unprobed = kept (fail-open), which shipped the exact dead 4K card the
  // gate exists to drop (the user's img_5248 hang class). Probes are fully
  // concurrent (Promise.all, 2KB Range segments) — 24 probes cost the same
  // wall-clock as 12; only bandwidth grows, by a few KB.
  const uniqueUrls = [...new Set(memoSurvivors.map(s => s.url))].slice(0, maxProbes);
  const verdicts = await Promise.all(uniqueUrls.map(async (url) => {
    const headers = transportSafeProbeHeaders(list.find(s => s.url === url)?.headers); // Task 355 R14-16: was verbatim s.headers
    let host = '(bad-url)', path = '';
    try { const u = new URL(url); host = u.hostname; path = u.pathname.slice(0, 40); } catch { return [url, { dead: true, why: 'bad url' }]; }
    // 1) playlist fetch — network errors / IP-class gates KEEP (unproven ≠ dead)
    const pl = await hlsProbePlaylist(url, headers, timeoutMs);
    if (pl.unproven) {
      if (isUrlMemoDead(url)) { console.log(`[hls-liveness] memo-dead drop (${pl.why}) ${host}${path}`); return [url, { dead: true }]; }
      if (!unprovenKeeps(pl.why)) { console.log(`[hls-liveness] drop (unproven: ${pl.why}) ${host}${path} [unprovenDrops]`); return [url, { dead: true }]; }
      console.log(`[hls-liveness] keep (${pl.why}) ${host}${path}`);
      return [url, { dead: false }];
    }
    if (pl.dead) {
      // Task 324: definitive playlist death → memoize the host ('not m3u8'
      // can be a legit DASH/MPD body — NOT proof of host death, never memoized)
      if (pl.why !== 'not m3u8') markUrlDead(url);
      console.log(`[hls-liveness] drop (playlist ${pl.why}) ${host}${path}`);
      return [url, { dead: true }];
    }
    // 2) descend to a MEDIA playlist (master → first variant → segments) and
    //    byte-fetch the FIRST real video segment. The decay class dies at
    //    SEGMENT level while every playlist level stays 200 — the probe must
    //    go all the way down (measured: master 200, variant 200, segment 502).
    let plBody = pl.body;
    let curUrl = url;
    let segUrl = null;
    for (let hop = 0; hop < 2 && !segUrl; hop++) {
      const next = hlsFirstSegmentUrl(plBody, curUrl);
      if (!next) break;
      if (!plBody.includes('#EXT-X-STREAM-INF')) { segUrl = next; break; } // media playlist → next IS the segment
      // master → next is a variant playlist; fetch it and descend
      const v = await hlsProbePlaylist(next, headers, timeoutMs);
      if (v.unproven) { if (isUrlMemoDead(next)) { console.log(`[hls-liveness] memo-dead drop (${v.why}) ${host}${path}`); return [url, { dead: true }]; } if (!unprovenKeeps(v.why)) { console.log(`[hls-liveness] drop (variant unproven: ${v.why}) ${host}${path} [unprovenDrops]`); return [url, { dead: true }]; } console.log(`[hls-liveness] keep (${v.why}) ${host}${path}`); return [url, { dead: false }]; }
      if (v.dead) { if (v.why !== 'not m3u8') markUrlDead(next); console.log(`[hls-liveness] drop (variant ${v.why}) ${host}${path}`); return [url, { dead: true }]; }
      plBody = v.body; curUrl = next;
    }
    if (!segUrl) {
      // Live-ish master with no resolvable variant/segment — keep (unproven);
      // under unprovenDrops a segment-less master cannot ride the /proxy
      // play path either — drop.
      if (unprovenDrops) { console.log(`[hls-liveness] drop (no segment resolvable) ${host}${path} [unprovenDrops]`); return [url, { dead: true }]; }
      console.log(`[hls-liveness] keep (no segment resolvable) ${host}${path}`);
      return [url, { dead: false }];
    }
    // 3) byte-fetch the first video segment — one retry on 5xx (Task 93 flap
    //    doctrine: a single transient 502 must not kill a card; the measured
    //    decay class is PERSISTENT "origin unavailable" and fails both tries).
    let segDead = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      let seg;
      try {
        seg = await guardedProbeFetch(segUrl, {
          headers: { 'User-Agent': HLS_LIVENESS_UA, Range: 'bytes=0-2047', ...transportSafeProbeHeaders(headers) }, // Task 355 R14-16: was ...(headers || {}) verbatim — this hop is upstream-body-driven
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        // Task 337: egress refusal = definitive dead (private-shaped segment).
        if (e?.code === 'EGRESS_PRIVATE') { console.log(`ls-liveness] drop (segment egress-refused) ${host}${path}`); return [url, { dead: true }]; }
        if (isUrlMemoDead(segUrl)) { console.log(`[hls-liveness] memo-dead drop (segment probe error) ${host}${path}`); return [url, { dead: true }]; }
        if (unprovenDrops) { console.log(`[hls-liveness] drop (segment probe error: ${String(e?.message || e).slice(0, 40)}) ${host}${path} [unprovenDrops]`); return [url, { dead: true }]; }
        console.log(`[hls-liveness] keep (segment probe error: ${String(e?.message || e).slice(0, 40)}) ${host}${path}`);
        return [url, { dead: false }];
      }
      try { await seg.body?.cancel().catch(() => {}); } catch {}
      if (seg.ok) { segDead = false; break; }
      if ([401, 403, 429].includes(seg.status)) {
        console.log(`[hls-liveness] keep (segment ip-class ${seg.status}) ${host}${path}`);
        return [url, { dead: false }];
      }
      console.log(`[hls-liveness] segment ${seg.status}${attempt ? ' (retry exhausted)' : ' — retrying'} ${host}${path}`);
      segDead = true;
      if (attempt === 0) await new Promise(r => setTimeout(r, 700));
    }
    if (segDead) {
      markUrlDead(url); // persistent segment death — memoize THIS playlist url
      console.log(`[hls-liveness] drop (segment dead) ${host}${path}`);
      return [url, { dead: true }];
    }
    return [url, { dead: false }];
  }));
  const verdictByUrl = new Map(verdicts);
  const probedOk = [...verdictByUrl.values()].filter(v => v && !v.dead).length;
  const probedDead = [...verdictByUrl.values()].filter(v => v && v.dead).length;

  const kept = memoSurvivors.filter((s) => {
    // Non-m3u8 formats (mp4/mkv/dash) bypass the HLS gate — their death is
    // the plain filterDeadStreams job, not this one.
    try { const u = new URL(s.url); if (!u.pathname.toLowerCase().includes('.m3u8') && !u.pathname.toLowerCase().includes('/playlist') && !s.url.includes('.m3u8')) return true; } catch { return true; }
    const v = verdictByUrl.get(s.url);
    return !v?.dead;
  });
  const dropped = memoSurvivors.length - kept.length;
  console.log(`[hls-liveness] gate summary: ${uniqueUrls.length} unique probed (${probedOk} passed, ${probedDead} dead), ${list.length} streams in (${list.length - memoSurvivors.length} memo-dropped), ${kept.length} kept`);
  if (dropped > 0) console.log(`[hls-liveness] ${dropped} dead HLS stream(s) dropped, ${kept.length} kept`);
  return kept;
}
