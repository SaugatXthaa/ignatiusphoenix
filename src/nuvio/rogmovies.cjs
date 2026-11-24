// Task 390 (audit-cf-run1: nuvio-bare-fetch-tier rogmovies.cjs): entry+final-hop egress policy on scraper rungs
const { assertPublicProbeEntry, assertPublicProbeUrl } = require('../utils/guardedProbe.cjs');
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
// RogMovies Scraper (Task 254 — ported from the user-uploaded draft, 2026-10 chain)
// ================================================================================
// Site: rogmovies.autos (verified live 2026-11-15: root 200, ts-search.php
// Typesense JSON byte-identical to the .im chain; search + post parse proven
// end-to-end on GodFather 2022). Chain history: rogmovies.one → .im (Task 360)
// → .asia → .autos (Task 569 — .im now 301s twice; catalog SHRANK in the
// migration: marquee titles like Inception/Interstellar are no longer indexed,
// the adapter is unchanged and correct, the upstream library is just smaller).
//
// VERIFIED CHAIN (2026-10-12, sandbox probes):
//   1. Search:  GET /ts-search.php?q={title}  (q — NOT query; query returns all)
//               → {found, hits[].document{id, imdb_id, permalink, post_title,
//                 post_thumbnail, category[]}}
//   2. Post:    {base}{permalink} → quality headers + nexdrive buttons:
//               - MOVIE posts:   <h5> "… NF WEB-DL 2160p 4K HEVC H.265 [12.7GB]"
//                 followed by <a href="https://nexdrive.fit/genxfm{id}/">
//               - SERIES posts:  <h3> "Season 1 Hindi-Series 480p WEB-DL x264 [750MB]"
//                 followed by <a href="https://nexdrive.beer/genxfm{id}/">
//               (the 2024-era draft expected h5 + nexdrive.fit only; both
//                header levels and both nexdrive TLDs are handled here)
//   3. Nexdrive: nexdrive.fit/genxfm{id}/ → 301 → nexdrive.beer page with
//               mirror buttons (2026 set differs from the draft's megaup/fastdl):
//                 V-Drive [Multi]  → one.vegadrive.app/s/{id}  → 301 .me
//                 V-Cloud          → vcloud.beer      (CF-gated from sandbox)
//                 Filepress GDrive → filebee.xyz      (CF-gated from sandbox)
//                 1fichier/vikingfile                   (resumable hosts, no
//                                                       direct extractor)
//   4. VegaDrive: /s/{id} page lists /d/{id}/{provider} for gofile,
//               buzzheavier, vikingfile, skydrop, transferit; each 302s via
//               /__vega_bridge/link/{id}?provider={p} to the real file-host
//               page. gofile.io/d/{code} resolves to a DIRECT video URL via
//               the shared katdrama gofile guest flow (resolveGofile export).
//   5. Draft's legacy mirrors (megaup.net direct .mkv, fastdl.beer embed)
//               are still probed first when present — some older posts keep
//               them; the bridge chain is the primary 2026 path.
//
// Cards: one DIRECT stream per (quality × resolved mirror server); 2160p 4K
// HEVC verified end-to-end (Dhamaal 4 post → 12.7GB 2160p file on gofile).
// Subtitles: MKV-embedded (ESub); the universal subtitle engine
// (src/utils/subtitleProviders.js) attaches multi-language tracks at the
// wrapper level.

'use strict';

const cheerio = require('cheerio');

const PROVIDER_NAME = 'RogMovies';
// Task 360 (2026-10-26): .one 301s every path → rogmovies.im (measured:
// ts-search.php serves the SAME Typesense JSON contract there; .com is a
// JS lander). Seed refreshed to .im.
// Task 569 (2026-11-15): .im 301s → .asia → .autos (measured: same
// ts-search.php Typesense contract + same post pages on .autos; requests
// still worked through the redirect hops — seed refreshed to the final
// origin to drop both hops and de-risk the chain). Pipeline re-verified
// end-to-end on GodFather 2022 (tmdb 863931): search → parse → nexdrive.
// Task 622 (measured 2026-11-25): the family rotated again — .autos ETIMEDOUTs
// from Render egress entirely and 301s elsewhere (.autos→.cyou→.beauty, all
// three shapes walked per-hop); .beauty is the live 200 origin serving the
// SAME ts-search.php Typesense contract + post pages (GodFather search
// found:1 verified live). Reseeded straight to the final origin per the
// Task-569 seed law.
const ROGMOVIES_BASE = 'https://rogmovies.beauty';
const TMDB_API_KEY = '439c478a771f35c05022f9feabcca01c';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Shared gofile resolver (Task 254 export) — reuses katdrama's guest-token
// cache, wt signer, finals cache and rate-limit resilience.
const { resolveGofile } = require('./katdrama.cjs');

// ─── got-scraping helpers (repo pattern) ────────────────────────────────────
let _gotScrapingMod = null;
function getGotScraping() {
  if (_gotScrapingMod !== null) return Promise.resolve(_gotScrapingMod);
  return import('got-scraping').then(function (mod) {
    _gotScrapingMod = mod.gotScraping || (mod.default && mod.default.gotScraping) || mod.default;
    return _gotScrapingMod;
  }).catch(function () {
    _gotScrapingMod = false;
    return false;
  });
}

async function fetchText(url, opts) {
  opts = opts || {};
  const gs = await getGotScraping();
  if (!gs) return null;
  try {
    assertPublicProbeEntry(url);
    const res = await gs({
      url,
      headers: Object.assign({
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'accept-language': 'en-US,en;q=0.9',
      }, opts.headers || {}),
      timeout: { request: opts.timeoutMs || 20000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode >= 400) return null;
    return res.body || null;
  } catch (e) {
    return null;
  }
}

async function fetchJson(url, opts) {
  const text = await fetchText(url, opts);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

// ─── TMDB lookup ────────────────────────────────────────────────────────────
async function getTmdbDetails(tmdbId, type) {
  try {
    const url = `https://api.themoviedb.org/3/${type === 'tv' ? 'tv' : 'movie'}/${tmdbId}?api_key=${TMDB_API_KEY}&language=en-US`;
    const data = await fetchJson(url, { timeoutMs: 12000 });
    if (!data) return null;
    const title = type === 'tv' ? data.name : data.title;
    const year = ((type === 'tv' ? data.first_air_date : data.release_date) || '').substring(0, 4);
    return title ? { title, year } : null;
  } catch (e) {
    return null;
  }
}

// ─── Search RogMovies via Typesense API ─────────────────────────────────────
async function searchRogMovies(query) {
  // `q` is the live parameter (the draft's `query` returns the full index)
  const data = await fetchJson(`${ROGMOVIES_BASE}/ts-search.php?q=${encodeURIComponent(query)}`, { timeoutMs: 20000 });
  if (!data || !Array.isArray(data.hits)) return [];
  return data.hits.map(h => ({
    id: h.document.id,
    imdb_id: h.document.imdb_id || '',
    permalink: h.document.permalink,
    title: h.document.post_title,
  })).filter(r => r.permalink);
}

// ─── Match search results to TMDB title/year ────────────────────────────────
function findBestMatch(results, title, year) {
  if (!results.length) return null;
  const titleLower = (title || '').toLowerCase();
  let bestScore = 0;
  let bestResult = null;
  for (const r of results) {
    const rTitle = (r.title || '').toLowerCase();
    let score = 0;
    const queryWords = titleLower.split(/\s+/).filter(w => w.length > 2);
    const matchingWords = queryWords.filter(w => rTitle.includes(w));
    score += matchingWords.length * 3;
    // every query word must be present (guards the fuzzy Typesense index:
    // "inception" must not match "Deception of the Novelist")
    if (queryWords.length > 1 && matchingWords.length < queryWords.length) score -= 25;
    if (year && rTitle.includes(year)) score += 20;
    const yearsInResult = r.title.match(/\b(19|20)\d{2}\b/g) || [];
    if (year && yearsInResult.length > 0 && !yearsInResult.includes(year)) score -= 15;
    if (rTitle.includes('collection') || rTitle.includes('imdb top')) score -= 10;
    if (score > bestScore) { bestScore = score; bestResult = r; }
  }
  return bestScore > 0 ? bestResult : null;
}

// ─── Parse post page: quality headers + nexdrive links ──────────────────────
function parsePostPage(html) {
  const $ = cheerio.load(html);
  const out = [];
  const seen = new Set();
  // Both header levels carry quality text (h5 movies / h3 series). Template
  // h5s ({{{data.formatted.post_title}}}) have no quality marker → skipped.
  $('h5, h3').each((i, el) => {
    const text = $(el).text().trim();
    if (!/480p|720p|1080p|2160p|4[kK]/i.test(text)) return;
    // Task 302 (A/B measured): the selectors below shipped MALFORMED —
    // 'aref*="nexdrive"]' (missing the a[ prefix), which throws "Unmatched
    // selector" in css-select on any page whose quality rows have following
    // siblings — the flake class the user kept hitting (2 streams one open,
    // 0 the next). Correct spelling restores the Task-301 census's exact
    // 16 rows on the RRR post; the VegaDrive /d/ leg below was likewise
    // never enumerable (its throw was swallowed by the bridge's catch —
    // the "mirror leg converts 0" diagnosis) and is reachable again.
    let nextEl = $(el).next();
    let attempts = 0;
    let nexdriveLink = null;
    while (nextEl.length > 0 && attempts < 4) {
      const link = nextEl.find('a[href*="nexdrive"]').attr('href') ||
                   (nextEl.is('a[href*="nexdrive"]') ? nextEl.attr('href') : null);
      if (link) { nexdriveLink = link; break; }
      nextEl = nextEl.next();
      attempts++;
    }
    if (!nexdriveLink) return;
    const key = text + '|' + nexdriveLink;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ header: text, nexdriveUrl: nexdriveLink });
  });
  return out;
}

// ─── Quality/codec/size/audio extraction (draft logic, verified text) ───────
function extractMeta(headerText) {
  const text = headerText || '';
  const lower = text.toLowerCase();
  let quality = 'unknown';
  if (lower.includes('2160p') || lower.includes('4k')) quality = '2160p';
  else if (lower.includes('1080p')) quality = '1080p';
  else if (lower.includes('720p')) quality = '720p';
  else if (lower.includes('480p')) quality = '480p';
  const codec = [];
  if (lower.includes('hevc') || lower.includes('x265') || lower.includes('h.265') || lower.includes('h265')) codec.push('HEVC');
  if (lower.includes('x264') || lower.includes('h.264') || lower.includes('h264')) codec.push('H264');
  if (lower.includes('10bit') || lower.includes('10-bit')) codec.push('10bit');
  let audio = '';
  const audioMatch = text.match(/(DD[PM]?5\.1|DD5\.1|AC3|EAC3|AAC5\.1)/i);
  if (audioMatch) audio = audioMatch[1];
  const sizeMatch = text.match(/\[([0-9.,]+\s*[KMGT]?B)\]/i);
  const size = sizeMatch ? sizeMatch[1] : '';
  let source = '';
  if (lower.includes('web-dl') || lower.includes('webdl')) source = 'WEB-DL';
  else if (lower.includes('bluray') || lower.includes('blu-ray')) source = 'BluRay';
  else if (lower.includes('predvd') || lower.includes('hdts') || lower.includes('cam')) source = 'CAM';
  // dual audio → both tracks playable in-file (sub+dub for animes)
  const dualAudio = /dual[- ]?audio|hin[- ]?eng|dual\b/i.test(text);
  return { quality, codec, audio, size, source, dualAudio, rawText: text };
}

// ─── Nexdrive → mirror buttons → resolvable direct URLs ─────────────────────
const VEGADRIVE_RE = /https?:\/\/one\.vegadrive\.(?:app|me)\/s\/[A-Za-z0-9]+/i;
const MEGAUP_RE = /https?:\/\/megaup\.net\/[^"'<>\s]+\.mkv/i;
// Task 301 (measured 2026-10-20): the embed .php-ness ROTATES by post age —
// current nexdrive.beer pages carry `fastdl.beer/embed?download=<id>` (no
// .php) while older ones use `/embed.php?download=`. Accept both (the same
// lesson vegamovies.cjs extractFastdlMap pinned as Task 210) or the whole
// source resolves to zero again on the next rotation.
const FASTDL_RE = /https?:\/\/(?:fastdl\.[a-z]+)\/embed(?:\.php)?\?download=[A-Za-z0-9]+/i;
// some nexdrive pages carry a DIRECT gofile link (measured: 480p page ships
// gofile.io/d/{code} alongside the vegadrive bridge — skips a whole hop)
const GOFILE_LINK_RE = /https?:\/\/gofile\.io\/d\/([A-Za-z0-9]+)/i;

async function resolveNexdriveMirrors(nexdriveUrl) {
  // Task 254: nexdrive.beer serves a LINK-STRIPPED variant to some requests
  // (measured: same URL full page with megaup/gofile links on one fetch,
  // light page with none on the next). One retry + a 90s per-URL cache
  // absorbs the variant flip without hammering the host.
  const cacheKey = nexdriveUrl.split('?')[0];
  const cached = _nexdriveCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 90000) return cached.mirrors;

  let html = await fetchText(nexdriveUrl, {
    headers: { referer: ROGMOVIES_BASE + '/' },
    timeoutMs: 20000,
  });
  let mirrors = html ? extractNexdriveMirrors(html) : {};
  if (!html || (!mirrors.megaup && !mirrors.fastdl && !mirrors.vegadrive && !mirrors.gofileCode)) {
    const html2 = await fetchText(nexdriveUrl, {
      headers: { referer: ROGMOVIES_BASE + '/' },
      timeoutMs: 15000,
    });
    if (html2) {
      const m2 = extractNexdriveMirrors(html2);
      if (m2.megaup || m2.fastdl || m2.vegadrive || m2.gofileCode) mirrors = m2;
    }
  }
  if (_nexdriveCache.size > 120) _nexdriveCache.clear();
  _nexdriveCache.set(cacheKey, { at: Date.now(), mirrors });
  return mirrors;
}

const _nexdriveCache = new Map();

function extractNexdriveMirrors(html) {
  const $ = cheerio.load(html);
  const mirrors = { megaup: null, fastdl: null, vegadrive: null, gofileCode: null };
  $('a[href]').each((i, el) => {
    const href = $(el).attr('href') || '';
    if (!mirrors.megaup && MEGAUP_RE.test(href)) mirrors.megaup = href;
    else if (!mirrors.fastdl && FASTDL_RE.test(href)) mirrors.fastdl = href;
    else if (!mirrors.vegadrive && VEGADRIVE_RE.test(href)) mirrors.vegadrive = href;
    else if (!mirrors.gofileCode) {
      const m = href.match(GOFILE_LINK_RE);
      if (m) mirrors.gofileCode = m[1];
    }
  });
  return mirrors;
}

// Task 263 (measured): nexdrive pages still list MegaUp rows whose files are
// DELETED upstream (fresh Dhamaal 4 480p listing → 404 @1.8s). The row's
// first-server-wins rule would commit that dead card and never try the
// row's live fastdl/googleusercontent leg — a wasted quality row on every
// such post. A cheap Range probe (6s cap) now guards the commit: dead
// MegaUp → fall through to fastdl exactly as if the button were absent.
async function megaupAlive(url) {
  const gs = await getGotScraping();
  if (!gs) return true; // no transport → cannot disprove; keep legacy behavior
  try {
    assertPublicProbeEntry(url);
    const res = await gs({
      url,
      method: 'GET',
      headers: { 'user-agent': UA, referer: 'https://megaup.net/', range: 'bytes=0-1' },
      timeout: { request: 6000 },
      throwHttpErrors: false,
      followRedirect: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    assertPublicFinalHopUrl(res && res.url);
    return res.statusCode === 200 || res.statusCode === 206 || res.statusCode === 302;
  } catch (e) {
    if (e && e.code === 'EGRESS_PRIVATE') return false; // policy refusal is a dead verdict, never "keep"
    return true; // probe transport error ≠ proof of death; ship-time liveness still guards
  }
}

// VegaDrive /s/{id} → provider bridges → gofile code (the resolvable server)
const GOFILE_D_RE = /gofile\.io\/(?:d\/|.*?[?&]c=)([A-Za-z0-9]+)/i;

// Ship policy: an upstream-adopted direct URL passes the public-name policy
// or the leg is dropped (null → caller falls through to the next leg).
// NOTE: deliberately NOT applied to resolveGofile's return — it can be this
// addon's own /proxy wrap, not an upstream target.
function publicShip(u) {
  try { return assertPublicProbeUrl(u); } catch { return null; }
}

// Task 256 RE-WALK (measured live, Dhamaal 4 post): vegadrive's provider
// ladder ROTATED — /d/{id}/gofile is GONE; the /s/{id} page now lists
// telegram / transferit / pixeldrain / skydrop hops. The pixeldrain hop
// 302s to a real pixeldrain.com/u/{pid} file (Dhamaal 4: osjR8i5M →
// availability:"" + 200 video/matroska). Resolve the bridge ONCE and return
// the winning mirror: pixeldrain ships as the canonical
// pixeldrain.com/api/file/{id} shape (hub_extractor contract; the
// streamGate file-level probe owns per-file liveness), a gofile code (if
// the provider ever returns to the ladder) still flows through the shared
// resolveGofile store-cookie flow.
async function resolveVegadriveBridge(vegaUrl) {
  try {
    const pageUrl = vegaUrl.replace('one.vegadrive.app', 'one.vegadrive.me');
    const html = await fetchText(pageUrl, { headers: { referer: 'https://nexdrive.beer/' }, timeoutMs: 20000 });
    if (!html) return null;
    const $ = cheerio.load(html);
    const dLinks = [];
    $('a[href*="/d/"]').each((i, el) => {
      const href = $(el).attr('href') || '';
      if (/__vega_bridge|terms|dmca|contact/.test(href)) return;
      dLinks.push(new URL(href, pageUrl).href);
    });
    if (!dLinks.length) return null;
    const gs = await getGotScraping();
    if (!gs) return null;
    const follow = async (dLink) => {
      try {
        assertPublicProbeEntry(dLink);
        const res = await gs({
          url: dLink,
          headers: { 'user-agent': UA, referer: pageUrl },
          timeout: { request: 12000 },
          throwHttpErrors: false,
          followRedirect: true,
          headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
        }).catch(() => null);
        assertPublicFinalHopUrl(res && res.url);
        return res && res.url ? res.url : '';
      } catch { return ''; }
    };
    // pixeldrain first — the only provider left with a server-side direct
    // extractor now that gofile left the ladder
    const pdLink = dLinks.find((l) => /\/pixeldrain\/?$/i.test(l));
    if (pdLink) {
      const m = (await follow(pdLink)).match(/pixeldrain\.com\/u\/([A-Za-z0-9]+)/i);
      if (m) return { kind: 'pixeldrain', id: m[1] };
    }
    // gofile hop — kept for the day the provider returns to the ladder
    for (const dLink of dLinks.filter((l) => l !== pdLink).slice(0, 4)) {
      const m = (await follow(dLink)).match(GOFILE_D_RE);
      if (m) return { kind: 'gofile', code: m[1] };
    }
  } catch (e) { /* honest fall-through */ }
  return null;
}

// fastdl.beer embed → direct .mp4/.mkv (2026 measured: the embed page is a
// JS redirector whose `reurl` var carries dl.php?link=<googleusercontent URL>)
async function resolveFastdl(fastdlUrl, referer) {
  const html = await fetchText(fastdlUrl, { headers: { referer }, timeoutMs: 15000 });
  if (!html) return null;
  const reurlMatch = html.match(/reurl\s*=\s*["']([^"']+)["']/i);
  if (reurlMatch) {
    try {
      const u = new URL(reurlMatch[1]);
      const link = u.searchParams.get('link');
      if (link && /^https?:\/\//.test(link)) return link;
      if (/googleusercontent|\.(mp4|mkv)/i.test(reurlMatch[1])) return reurlMatch[1];
    } catch { /* legacy patterns below */ }
  }
  const srcMatch = html.match(/<source[^>]*src="([^"]+)"/i);
  if (srcMatch) return srcMatch[1];
  const fileMatch = html.match(/file\s*:\s*["']([^"']+\.(?:mp4|mkv|m3u8))["']/i);
  if (fileMatch) return fileMatch[1];
  const mp4Match = html.match(/https?:\/\/[^"'<>\s]+\.(?:mp4|mkv)[^"'<>\s]*/i);
  return mp4Match ? mp4Match[0] : null;
}

// ─── Main: getStreams(tmdbId, type, season, episode) ────────────────────────
async function getStreams(tmdbId, type, season, episode, preloaded) {
  // Task 255: preloaded.hostUrl = this addon's public origin — gofile store
  // finals need the /proxy+cookie wrap (players cannot send the accountToken
  // cookie the new store gate requires).
  const hostUrl = preloaded?.hostUrl || '';
  try {
    const mediaType = type === 'tv' ? 'tv' : 'movie';
    const tmdb = await getTmdbDetails(tmdbId, mediaType);
    if (!tmdb) return [];

    const results = await searchRogMovies(tmdb.title);
    if (!results.length) return [];

    const match = findBestMatch(results, tmdb.title, tmdb.year);
    if (!match) return [];

    const html = await fetchText(ROGMOVIES_BASE + match.permalink, { timeoutMs: 25000 });
    if (!html) return [];

    const parsed = parsePostPage(html);
    if (!parsed.length) return [];

    // For TV, prefer headers matching the requested season
    let relevant = parsed;
    if (mediaType === 'tv' && season) {
      const seasonHits = parsed.filter(p => new RegExp(`season\\s*0*${season}\\b|s0*${season}\\b`, 'i').test(p.header));
      if (seasonHits.length) relevant = seasonHits;
    }
    // 480p-only posts still resolve; order by quality weight (4K first)
    const order = { '2160p': 4, '1080p': 3, '720p': 2, '480p': 1 };
    relevant = relevant
      .map(p => ({ ...p, meta: extractMeta(p.header) }))
      .sort((a, b) => (order[b.meta.quality] || 0) - (order[a.meta.quality] || 0))
      .slice(0, 8);

    // Task 254: rows resolve in PARALLEL (concurrency 3, per-row 11s race).
    // Sequential processing + one stalled gofile leg per row blew the whole
    // 34s source budget before the fast rows ever resolved (measured:
    // 0 cards in 35.9s with the 480p MegaUp row last in queue).
    // Per row: FIRST resolving server wins (bollyflix one-card-per-quality
    // doctrine) — megaup direct → fastdl direct → gofile. Slower legs only
    // run when no faster server has landed for the row.
    const PER_ROW_MS = 11000;
    function withTimeout(promise, ms) {
      return Promise.race([promise, new Promise(r => setTimeout(() => r(null), ms))]);
    }
    async function resolveRow(p) {
      const meta = p.meta;
      const label = [meta.quality, meta.size, meta.codec.join('+'), meta.audio, meta.source]
        .filter(Boolean).join(' · ');
      const serverLabel = (srv) => `RogMovies\n${meta.quality}${srv ? ' · ' + srv : ''}`;
      const audioTracks = meta.dualAudio ? ['Hindi', 'English'] : undefined;

      const mirrors = await resolveNexdriveMirrors(p.nexdriveUrl);

      // 1) legacy direct .mkv (megaup) — instant card, skip everything else
      //    (Task 263: only after a Range liveness probe — deleted listings
      //    fall through to fastdl instead of wasting the row)
      const megaupShip = publicShip(mirrors.megaup);
      if (megaupShip && (await withTimeout(megaupAlive(megaupShip), 6000))) {
        return [{
          name: serverLabel('MegaUp'),
          title: label,
          url: megaupShip,
          quality: meta.quality,
          size: meta.size,
          headers: { 'User-Agent': UA, Referer: 'https://megaup.net/' },
        }];
      }
      // 2) legacy fastdl embed → direct (bounded 6s)
      if (mirrors.fastdl) {
        const direct = await withTimeout(resolveFastdl(mirrors.fastdl, p.nexdriveUrl), 6000);
        const fastdlShip = publicShip(direct);
        if (fastdlShip) {
          return [{
            name: serverLabel('FastDL'),
            title: label,
            url: fastdlShip,
            quality: meta.quality,
            size: meta.size,
            headers: { 'User-Agent': UA, Referer: 'https://fastdl.beer/' },
          }];
        }
      }
      // 3) gofile legs — page-direct code first (skips the bridge hop), then
      // the VegaDrive bridge (Task 256: pixeldrain-first — gofile left the
      // provider ladder; resolveGofile's caches/stall-memory absorb cost).
      let code = mirrors.gofileCode;
      let pdFinal = null;
      if (!code && mirrors.vegadrive) {
        const bridge = await withTimeout(resolveVegadriveBridge(mirrors.vegadrive), 8000);
        if (bridge && bridge.kind === 'gofile') code = bridge.code;
        else if (bridge && bridge.kind === 'pixeldrain') pdFinal = `https://pixeldrain.com/api/file/${bridge.id}`;
      }
      if (pdFinal) {
        const pdShip = publicShip(pdFinal);
        if (pdShip) {
          return [{
            name: serverLabel('PixelDrain'),
            title: label,
            url: pdShip,
            quality: meta.quality,
            size: meta.size,
          }];
        }
      }
      if (code) {
        const direct = await withTimeout(resolveGofile(code, hostUrl), 9000);
        if (direct) {
          return [{
            name: serverLabel('GDrive'),
            title: label,
            url: direct,
            quality: meta.quality,
            size: meta.size,
            ...(audioTracks && { audioTracks }),
          }];
        }
      }
      return [];
    }

    async function mapLimited(items, limit, fn) {
      const results = [];
      let i = 0;
      await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (i < items.length) {
          const idx = i++;
          try { results[idx] = await fn(items[idx]); } catch { results[idx] = []; }
        }
      }));
      return results;
    }

    const rowResults = await mapLimited(relevant, 3, (p) => Promise.race([
      resolveRow(p),
      new Promise(r => setTimeout(() => r([]), PER_ROW_MS)),
    ]));
    const streams = rowResults.flat();

    console.log(`[RogMovies] ${tmdb.title}: ${parsed.length} quality rows → ${streams.length} direct stream(s)`);
    return streams;
  } catch (e) {
    console.error(`[RogMovies] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  searchRogMovies,
  parsePostPage,
  extractMeta,
  findBestMatch,
  PROVIDER_NAME,
  ROGMOVIES_BASE,
};
