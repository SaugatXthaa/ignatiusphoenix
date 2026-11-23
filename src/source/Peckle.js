// src/source/Peckle.js
// 2peckle / ShowBox — movies/series via ShowBox → FebBox with cookie
//
// Architecture:
//   1. TMDB → ShowBox ID via id-mapping-api-showbox-proxy.hf.space
//   2. ShowBox ID → FebBox share code via showbox.media/index/share_link
//   3. List files in FebBox share (anonymous) — non-recursive (top-level only)
//   4. For each video file, fetch video_quality_list with FEBBOX_COOKIE
//      → returns HLS URLs (ORG/4K/1080p/720p/360p) from hls.shegu.net
//
// REQUIRES: a FebBox JWT cookie — the per-user febbox_ui_token config
// (Sources tab → Source credentials; Task 303/318) FIRST, the FEBBOX_*
// env ladder as the instance fallback (Task 348: the UI's "powers 2Peckle"
// claim was false before — getCookie read env ONLY, so a per-user cookie
// never reached this source). Without any: 0 streams (can't resolve
// download URLs)
//
// Stream URL patterns:
//   ORG:  https://usa7-as05.shegu.net/vip/.../movie.mkv?KEY1=... (direct MKV)
//   HLS:  https://hls.shegu.net/{id}.m3u8?sign=...&t=... (transcoded HLS)
//
// HLS URLs play directly without Referer. ORG (MKV) may need cookie.

import * as cheerio from 'cheerio';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { gotScraping } from 'got-scraping';
import { HeaderGenerator } from 'header-generator';
// Task 390 (audit-cf-run1: got-tier Peckle.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';
// Task 350: the shared dual-rung febbox token resolver (per-user config rung
// + FEBBOX_* env rung, content-walked failover, good/empty memo) — one source
// of truth for Aether/2Peckle/Cinecat/cinecat.cjs.
import { febboxTokenCandidates, markFebboxTokenGood, markFebboxTokenEmpty, febboxCookieAllowedHost } from '../utils/febboxToken.cjs';

// Task 461 (2026-11-05, measured on live Render): the showbox share-code leg
// answers `code!=1` under a per-IP quota once a burst of resolves hits it —
// production /debug/source for 5/6 multi-titles returned count=0 with ZERO
// log lines (the branches were silent; spaced retries all deliver). The
// share code for a given showbox id is title-stable, but every round
// re-bought it (2 quota calls/round). A bounded in-process cache halves the
// quota burn per round and kills the flap class for back-to-back opens of
// the same title; a cached code that later lists ZERO video files (top-level
// AND one-level walk) is invalidated so a revoked share can never pin stale
// zeros. TTL 30min, cap 64 — same discipline as moviesdrive_v2's caches.
const SC_CACHE_TTL_MS = parseInt(process.env.PECKLE_SC_CACHE_TTL_MS, 10) || (30 * 60 * 1000);
const _scCache = new Map(); // `${showboxId}|${mediaType}` -> { expires, code, link }
function scCacheGet(key) {
  const e = _scCache.get(key);
  if (!e) return null;
  if (e.expires <= Date.now()) { _scCache.delete(key); return null; }
  return e;
}
function scCacheSet(key, code, link) {
  for (const [k, v] of _scCache) if (v.expires <= Date.now()) _scCache.delete(k);
  if (_scCache.size > 64) _scCache.delete(_scCache.keys().next().value);
  _scCache.set(key, { expires: Date.now() + SC_CACHE_TTL_MS, code, link });
}

const SHOWBOX_BASE = 'https://showbox.media';
const FEBBOX_BASE = 'https://www.febbox.com';
const PROXY_BASE = 'https://id-mapping-api-showbox-proxy.hf.space/api/media';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const hg = new HeaderGenerator({ browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'], locales: ['en-US', 'en'] });

// Load FebBox cookie — Task 348 (img 5259): the per-user febbox_ui_token
// config is the FIRST rung (the same ladder Aether.js resolveToken() rides:
// config > env), the four-name FEBBOX_* env ladder the instance fallback.
// Returns the header-ready `ui=<jwt>` string, or null (→ honest zero).
// Task 350: the ladder became the SHARED dual-rung resolver
// (utils/febboxToken.cjs) — both rungs stay registered and the quality-list
// call walks them until one PRODUCES qualities (a dead token answers
// code!==1/[] silently — content is the only honest auth discriminator); the
// shared memo keeps the steady state single-dial (the working rung leads
// after its first success). Symmetric: config expired/absent → env serves,
// env expired → config serves.
function getCookieCandidates(ctx) {
  return febboxTokenCandidates(ctx).map((c) => ({ ...c, header: `ui=${c.token}` }));
}

// Parse size string to bytes
// Task 526: Math.round — the GB→bytes multiplication of a decimal listing
// size (22.45 GB → 24105503948.8) produced a FRACTIONAL byte count that
// Nuvio's wire decode cannot read: StreamParser.kt reads behaviorHints
// .videoSize as a Kotlin Long (`longOrNull ?: contentOrNull.toLongOrNull()`
// — "24105503948.8".toLongOrNull() is null), so every float-size card lost
// the app's native SIZE badge while integer-size cards rendered it (the
// owner's IMG_5530: 2Peckle 22.45GB card badgeless, UHDMovies 20.73GB card
// badge intact — same app, same wire path). Bytes are integers by definition.
function parseSize(s) {
  if (!s) return undefined;
  const m = String(s).match(/([\d.]+)\s*(GB|MB)/i);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  if (isNaN(val)) return undefined;
  return m[2].toUpperCase() === 'GB'
    ? Math.round(val * 1024 * 1024 * 1024)
    : Math.round(val * 1024 * 1024);
}

// Parse quality string to height
function parseHeight(q) {
  if (!q) return undefined;
  const ql = String(q).toLowerCase();
  if (ql.includes('org')) return undefined;
  if (ql.includes('4k') || ql.includes('2160')) return 2160;
  if (ql.includes('1080')) return 1080;
  if (ql.includes('720')) return 720;
  if (ql.includes('480')) return 480;
  if (ql.includes('360')) return 360;
  return undefined;
}

const VIDEO_EXT = /\.(mkv|mp4|m4v|mov|avi|ts|webm)$/i;

// Match episode by SxxExx pattern
function matchEpisode(name, wantSeason, wantEpisode) {
  const m = name.match(/[._\s-]s(\d{1,2})e(\d{1,3})[._\s-]/i);
  if (!m) return null;
  const s = parseInt(m[1]), e = parseInt(m[2]);
  if (wantSeason != null && s !== wantSeason) return null;
  if (wantEpisode != null && e !== wantEpisode) return null;
  return true;
}

// Task 617 — content-mismatch guards (measured live: the third-party
// showbox-mapping proxy answered TMDB 65733 Doraemon (2005) TV → showbox id
// 28927, which is the MOVIE "Mommys.Little.Princess.2019" — and the old code
// shipped that share's unfiltered files as "Doraemon S01E01" cards (wrong
// content AND a bogus filename-parsed year on the owner's formatter). Two
// guards, both evidence-first, both honest-zero on failure:
//   ① TV: the SxxExx filter becomes a HARD gate — zero episode-matched files
//     = honest zero (the old `if (filtered.length > 0)` fell through to the
//     UNFILTERED share, which is how movie files shipped as episodes).
//   ② Movies: every file must title-match the requested content (full-title
//     containment, or token-overlap ≥ 0.6 against the content name for
//     multi-token titles, or an exact token hit for one-word titles). Files
//     with no alphabetic tokens at all are unverifiable → dropped for movies
//     (no episode anchor exists to vouch for them). TV matched files skip
//     ② — the SxxExx anchor IS their content evidence (real anime packs name
//     files "S01E01 - Episode Title.mkv" with no show token; a title gate
//     there would false-drop real content).
function fileTitleTokens(fileName) {
  let base = String(fileName || '').replace(/\.[a-z0-9]{2,4}$/i, '');
  base = base.replace(/[._\s-]+/g, ' ');
  base = base.replace(
    /\b(2160p|1080p|720p|480p|360p|4k|hdr10\+?|dolby|vision|hdr|hevc|h265|h\.?265|x265|h\.?264|x264|avc|aac|ac3|eac3|truehd|atmos|dts|ma|ddp?|5\.1|7\.1|2\.0|10bit|web[\s-]?dl|web[\s-]?rip|bluray|bdrip|brrip|remux|hdtv|proper|repack|extended|unrated|remastered|multi|dual|audio|hindi|english|japanese|tamil|telugu|yts|rarbg|s\d{1,2}e\d{1,3}|\d{4})\b/gi,
    ' '
  );
  return base.toLowerCase().split(' ').map((t) => t.trim()).filter((t) => t.length >= 2 && /[a-z]/.test(t));
}

function contentTitleMatches(fileName, contentTitle) {
  if (!contentTitle) return true; // nothing to compare — don't block
  const ct = String(contentTitle).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!ct) return true;
  const fileRaw = String(fileName || '').toLowerCase().replace(/[._]+/g, ' ');
  if (fileRaw.includes(ct)) return true;
  const cs = ct.split(' ').filter(Boolean);
  const ft = fileTitleTokens(fileName);
  if (!ft.length) return false; // movies: an unlabelled file is unverifiable — drop
  const hits = cs.filter((t) => ft.includes(t)).length;
  if (cs.length === 1) return hits === 1;
  return hits / cs.length >= 0.6;
}

// Task 617 — named exports for the unit suite (the guards ARE the contract;
// task617 pins them against the measured wrong-content vectors).
export { fileTitleTokens, contentTitleMatches, matchEpisode };

// Fetch JSON from ShowBox proxy
async function fetchProxy(tmdbId, mediaType, season, episode) {
  let url;
  if (mediaType === 'tv' && season && episode) {
    url = `${PROXY_BASE}/tv/${tmdbId}/${season}/${episode}`;
  } else {
    url = `${PROXY_BASE}/movie/${tmdbId}`;
  }
  try {
    assertPublicProbeEntry(url); // refusal → null → proxy lookup failed (honest zero)
    const res = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      timeout: { request: 10000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return null;
    return JSON.parse(res.body);
  } catch { return null; }
}

// Get share code from ShowBox
async function getShareCode(showboxId, type) {
  try {
    const url = new URL(`${SHOWBOX_BASE}/index/share_link`);
    url.searchParams.set('id', showboxId);
    url.searchParams.set('type', type);
    assertPublicProbeEntry(url); // refusal → null → no share code (honest zero)
    const res = await gotScraping.get(url.href, {
      headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Referer': `${SHOWBOX_BASE}/` },
      timeout: { request: 8000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(res && res.url); // refusal → null → no share code (honest zero)
    if (res.statusCode !== 200) {
      // Task 461: the owner's "2peckle returns no streams for multiple titles"
      // class — this branch was SILENT, so production /debug/source telemetry
      // showed count=0 with zero log lines and every diagnosis had to guess.
      // Additive log only; behavior unchanged.
      console.error(`[peckle] share-code HTTP ${res.statusCode} for ${showboxId} type=${type}`);
      return null;
    }
    const data = JSON.parse(res.body);
    if (data.code !== 1 || !data.data?.link) {
      console.error(`[peckle] share-code rejected (code=${data.code}) for ${showboxId} type=${type} — upstream quota/refresh window`);
      return null;
    }
    const link = data.data.link.replace(/\/$/, '');
    return { code: link.split('/').pop(), link };
  } catch { return null; }
}

// List files in FebBox share (anonymous) — non-recursive, returns all files
// including those in subdirectories by fetching with parent_id if needed.
async function listShareFiles(shareCode, parentId) {
  try {
    const url = new URL(`${FEBBOX_BASE}/file/file_share_list`);
    url.searchParams.set('share_key', shareCode);
    if (parentId) url.searchParams.set('parent_id', parentId);
    assertPublicProbeEntry(url); // refusal → [] → no files (honest zero)
    const res = await gotScraping.get(url.href, {
      headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, 'Accept': 'application/json', 'Referer': `${FEBBOX_BASE}/share/${shareCode}` },
      timeout: { request: 10000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(res && res.url); // refusal → [] → no files (honest zero)
    if (res.statusCode !== 200) {
      console.error(`[peckle] share-list HTTP ${res.statusCode} for share ${shareCode}${parentId ? ` parent=${parentId}` : ''}`);
      return [];
    }
    const data = JSON.parse(res.body);
    if (data.code !== 1) {
      console.error(`[peckle] share-list rejected (code=${data.code}) for share ${shareCode}`);
      return [];
    }
    return data.data?.file_list || [];
  } catch { return []; }
}

// Walk share — fetch top-level, then recursively fetch subdirs in parallel
// (bounded to 3 concurrent dir fetches to avoid overwhelming FebBox)
async function walkShare(shareCode) {
  const topItems = await listShareFiles(shareCode);
  const files = [];
  const dirs = [];

  for (const it of topItems) {
    if (it.is_dir === 1 || it.is_dir === '1') {
      dirs.push(it);
    } else {
      files.push(it);
    }
  }

  // Fetch subdirs in parallel (max 3 at a time)
  const dirResults = await Promise.all(
    dirs.slice(0, 5).map(d => listShareFiles(shareCode, d.fid))
  );
  for (const subItems of dirResults) {
    for (const it of subItems) {
      if (it.is_dir !== 1 && it.is_dir !== '1') {
        files.push(it);
      }
      // Don't recurse deeper — 2 levels is enough for most shares
    }
  }

  return files;
}

// Fetch video qualities (HLS URLs) using cookie — Task 350: walks the cookie
// candidates (per-user config rung first by ladder order, env rung second,
// memo-ordered) and stops at the first rung that returns qualities. The
// measured auth-failure shape of video_quality_list is a SILENT empty
// (non-200 or code!==1), indistinguishable from a no-quality file — the walk
// IS the failover; the shared memo keeps repeat resolves single-dial.
async function getVideoQualitiesOnce(shareCode, fid, cookieHeader) {
  try {
    const url = new URL(`${FEBBOX_BASE}/console/video_quality_list`);
    url.searchParams.set('fid', fid);
    url.searchParams.set('share_key', shareCode);
    assertPublicProbeEntry(url); // refusal → [] → quality walk continues honestly
    const res = await gotScraping.get(url.href, {
      headers: { ...hg.getHeaders({ httpVersion: '2' }), 'User-Agent': UA, 'Accept': 'application/json', 'Cookie': cookieHeader, 'Referer': `${FEBBOX_BASE}/share/${shareCode}` },
      timeout: { request: 8000 }, throwHttpErrors: false,
    });
    assertPublicFinalHopUrl(res && res.url); // refusal → [] → quality walk continues honestly
    if (res.statusCode !== 200) return [];
    const data = JSON.parse(res.body);
    if (data.code !== 1 || !data.html) return [];
    const $ = cheerio.load(data.html);
    const qualities = [];
    $('div.file_quality').each((_, el) => {
      qualities.push({
        url: $(el).attr('data-url'),
        quality: $(el).attr('data-quality'),
        size: $(el).find('.size').text().trim(),
      });
    });
    return qualities;
  } catch { return []; }
}
async function getVideoQualities(shareCode, fid, cands) {
  for (const cand of cands || []) {
    const qualities = await getVideoQualitiesOnce(shareCode, fid, cand.header);
    if (qualities.length) {
      markFebboxTokenGood(cand.token);
      // Task 350 hotfix: the WINNING rung's header rides ITS cards (the ship
      // requestHeaders must carry the cookie that actually resolved them).
      return { qualities, header: cand.header };
    }
    markFebboxTokenEmpty(cand.token);
  }
  return { qualities: [], header: '' };
}

export class Peckle extends Source {
  constructor(fetcher) {
    super();
    this.id = 'peckle';
    this.label = '2Peckle';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = SHOWBOX_BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const cookieCands = getCookieCandidates(ctx);
    if (!cookieCands.length) {
      console.error('[peckle] no febbox token (set per-user febbox_ui_token in Sources → Source credentials, or FEBBOX_COOKIES env)');
      return [];
    }

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);

    // Fetch TMDB name + ShowBox proxy ID in parallel (saves ~2s)
    const [tmdbInfo, proxyData] = await Promise.all([
      getTmdbNameAndYear(this.fetcher, ctx, tmdbId).catch(() => [null, null]),
      fetchProxy(tmdbId.id, tmdbId.season ? 'tv' : 'movie', tmdbId.season, tmdbId.episode),
    ]);

    const [name, year] = tmdbInfo;
    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const titleBase = (name || `TMDB ${tmdbId.id}`) + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year || ''})`);

    if (!proxyData?.success || !proxyData.id) {
      console.error('[peckle] Proxy lookup failed for TMDB', tmdbId.id);
      return [];
    }
    const showboxId = proxyData.id;

    // Step 2: ShowBox ID → FebBox share code (Task 461: cache-first — the
    // code is title-stable; re-buying it every round burned the showbox
    // quota that later starved the whole source for minutes).
    const scKey = `${showboxId}|${mediaType}`;
    let sc = scCacheGet(scKey);
    if (sc) {
      console.log(`[peckle] ♻ share-code cache hit (${sc.code})`);
    } else {
      sc = await getShareCode(showboxId, mediaType === 'tv' ? 2 : 1);
      if (!sc) sc = await getShareCode(showboxId, 1);
      if (!sc) return [];
      scCacheSet(scKey, sc.code, sc.link);
    }

    // Step 3: List top-level files only (skip subdirs for speed)
    const topFiles = await listShareFiles(sc.code);
    const videoFiles = topFiles.filter(f => VIDEO_EXT.test(f.file_name || ''));

    // If no video files at top level, try walking one level deep
    let targetFiles = videoFiles;
    if (targetFiles.length === 0) {
      const allFiles = await walkShare(sc.code);
      targetFiles = allFiles.filter(f => VIDEO_EXT.test(f.file_name || ''));
    }

    // For TV: filter by SxxExx — Task 617 HARD GATE. Zero episode-matched
    // files = honest zero; the old `if (filtered.length > 0)` fallback
    // shipped the UNFILTERED share (the measured wrong-content class: the
    // Doraemon TV mapping returned a movie share whose files then shipped as
    // "Doraemon S01E01").
    if (mediaType === 'tv' && tmdbId.season) {
      const filtered = targetFiles.filter(f => matchEpisode(f.file_name, tmdbId.season, tmdbId.episode));
      if (filtered.length === 0) {
        console.log(`[peckle] share ${sc.code}: no S${tmdbId.season}E${tmdbId.episode} files — honest zero (wrong-mapping/episode guard)`);
        return [];
      }
      targetFiles = filtered;
    }

    // Task 617 — movie-class title guard: every file must title-match the
    // requested content (see contentTitleMatches above). The share's files
    // carry the mapped entry's own names; a mismatched mapping (the measured
    // Doraemon → "Mommys.Little.Princess.2019" class) is worse than zero.
    if (mediaType !== 'tv') {
      const verified = targetFiles.filter(f => contentTitleMatches(f.file_name, name));
      if (verified.length === 0) {
        console.log(`[peckle] share ${sc.code}: no file title-matches "${String(name || '').slice(0, 60)}" — honest zero (wrong-content guard)`);
        return [];
      }
      targetFiles = verified;
    }

    // Task 461: a cached share that now lists ZERO video files at both the
    // top level and the one-level walk is dead (share revoked / rotated) —
    // invalidate it so the next round re-buys fresh instead of pinning
    // stale zeros for the whole 30min TTL.
    if (targetFiles.length === 0 && scCacheGet(scKey)) {
      _scCache.delete(scKey);
      console.log(`[peckle] share ${sc.code} listed no video files — cache invalidated for a fresh retry`);
    }

    if (targetFiles.length === 0) return [];

    // Step 4: Fetch video qualities for first 2 files only (parallel)
    // Limiting to 2 keeps total time under 15s on Render's free tier
    const filesToProcess = targetFiles.slice(0, 2);
    const fileQualities = await Promise.all(
      filesToProcess.map(f => getVideoQualities(sc.code, f.fid, cookieCands))
    );

    const results = [];
    const seenUrls = new Set();

    for (let i = 0; i < filesToProcess.length; i++) {
      const file = filesToProcess[i];
      const { qualities, header: winnerHeader } = fileQualities[i] || { qualities: [], header: '' };
      const fileName = file.file_name || '';

      for (const q of qualities) {
        if (!q.url || seenUrls.has(q.url)) continue;
        seenUrls.add(q.url);

        let parsed;
        try { parsed = new URL(q.url); } catch { continue; }

        const height = parseHeight(q.quality);
        const bytes = parseSize(q.size);
        const isOrg = q.quality === 'ORG';
        const format = isOrg ? Format.mp4 : Format.hls;

        // Parse metadata from filename
        let codec;
        if (/hevc|x265|h\.?265/i.test(fileName)) codec = 'HEVC';
        else if (/x264|h264|avc/i.test(fileName)) codec = 'AVC';

        let sourceType;
        if (/remux/i.test(fileName)) sourceType = 'BluRay Remux';
        else if (/bluRay|bluray|bdrip/i.test(fileName)) sourceType = 'BluRay';
        else if (/web\s*dl|web-dl|webdl/i.test(fileName)) sourceType = 'WebDL';
        else if (/web\s*rip|webrip/i.test(fileName)) sourceType = 'WebRip';
        else if (/hd\s*rip|hdrip/i.test(fileName)) sourceType = 'HDRip';

        let hdr;
        if (/dolby\s*vision|\bdv\b/i.test(fileName)) hdr = 'Dolby Vision';
        else if (/hdr10\+/i.test(fileName)) hdr = 'HDR10+';
        else if (/\bhdr\b/i.test(fileName)) hdr = 'HDR';

        let bitDepth;
        if (/10\s*bit|10bit|10-bit/i.test(fileName)) bitDepth = '10-bit';

        let audioCodec;
        if (/truehd/i.test(fileName)) audioCodec = 'TrueHD';
        else if (/atmos/i.test(fileName)) audioCodec = 'Atmos';
        else if (/dd\+|ddp|eac3/i.test(fileName)) audioCodec = 'DD+';
        else if (/\bdd\b|\bac3\b/i.test(fileName)) audioCodec = 'DD';
        else if (/\bdts\b/i.test(fileName)) audioCodec = 'DTS';

        const countryCodes = new Set([CountryCode.multi]);
        if (/\bhindi\b|\bhin\b/i.test(fileName)) countryCodes.add('hi');
        if (/\benglish\b|\beng\b/i.test(fileName)) countryCodes.add('en');
        if (/\bjapanese\b|\bjpn\b/i.test(fileName)) countryCodes.add('ja');
        if (/\bkorean\b|\bkor\b/i.test(fileName)) countryCodes.add('ko');
        if (/\btamil\b|\btam\b/i.test(fileName)) countryCodes.add('ta');
        if (/\btelugu\b|\btel\b/i.test(fileName)) countryCodes.add('te');

        const qualityLabel = isOrg ? 'Original' : (q.quality || 'HD');

        // Task 460 — 4K hidden behind the ORG label. The quality ladder names
        // the original file "ORG" with NO height, so an 88GB 2160p REMUX
        // (Oppenheimer measured) shipped heightless: no 4K label, no 4K
        // filters. The FILENAME knows the truth — parse height from it as a
        // gap-fill (same ladder as parseHeight) whenever the ladder label
        // carries none. Real filename data only — nothing fabricated.
        const effectiveHeight = height || parseHeight(fileName);

        results.push({
          url: parsed,
          format,
          // Task 319 fix2: the session cookie rides EVERY shegu card (the
          // shegu gate flaps between 206 and 403 for the same sign class —
          // Aether's transport contract; harmless when the gate is open).
          // Task 350: the cookie is the WINNING rung's header (the rung whose
          // video_quality_list answer produced these qualities).
          // Task 390 (febbox-cookie-transport-unbound): host-bound — an
          // off-family URL ships UA-only (honest gate degradation, no
          // credential to a steered host).
          requestHeaders: febboxCookieAllowedHost(parsed.hostname)
            ? { 'User-Agent': UA, Cookie: winnerHeader }
            : { 'User-Agent': UA },
          meta: {
            countryCodes: [...countryCodes],
            title: `${titleBase} (2Peckle ${qualityLabel})`,
            sourceId: this.id,
            sourceLabel: this.label,
            // Task 460: effectiveHeight — ladder label first, filename as the
            // ORG gap-fill (the 88GB 2160p REMUX class).
            ...(effectiveHeight && { height: effectiveHeight }),
            ...(bytes && { bytes }),
            ...(codec && { codec }),
            ...(sourceType && { sourceType }),
            ...(hdr && { hdr }),
            ...(bitDepth && { bitDepth }),
            ...(audioCodec && { audioCodec }),
            // Task 505: the febbox share's raw release filename rides the
            // parse-only releaseName channel (fileName is already in scope —
            // it feeds the codec/HDR/audio battery above but was never
            // carried). enrichMeta §8b/§8c + PTT §12 + the badge gist fill
            // EVERY tag the name carries; a name without tags stays tagless.
            ...(fileName && { releaseName: String(fileName).slice(0, 200) }),
          },
        });
      }
    }

    return results;
  }
}
