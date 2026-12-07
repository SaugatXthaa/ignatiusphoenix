// src/nuvio/movies4u.cjs
// movies4u.vet (ex .gp) — the WordPress dual-audio download site (movies /
// web series / TV shows / Hindi-dubbed anime / multi-country dramas), up to
// 2160p prints. Task 595.
//
// Owner: "Here is movies4u https://movies4u.gp/ Do everything that it need to
// do same like those new sources every that we need. Upto 4kstreams, correct
// enriched metadata, subtitles, animes, drama. Continue now"
//
// MEASURED FIRST (2026-11-18/19, sandbox egress — nothing guessed):
//
//   SITE — server-rendered WordPress 7.1.5 (movies4u.gp). Discovery measured
//   on TWO channels: the WP REST search (GET /wp-json/wp/v2/search?search=…
//   → clean [{title,url}] JSON, 200 on both family domains) and the classic
//   /​?s= HTML page (h2>a post links). The phisher98/TVVVV domains.json
//   tracker carries 'movies4u': 'https://new8.movies4u.garden' — its HOME is
//   server-rendered WP but its search 301s to a JS shell (/search.html?q=)
//   and its post pages ship "Download Links Disabled!" with ZERO download
//   anchors (measured on the Dune Part Two post). movies4u.gp is the only
//   domain with the live chain, so it is PRIMARY; the tracker value joins
//   the candidate ladder only through the same wp-json validation probe.
//
//   Task 607 (2026-11-21): movies4u.gp now 301s every route to
//   movies4u.vet (measured: /, /?s=, /wp-json — all 301 → .vet 200).
//   Production evidence: the Render probe answered "No confident match for
//   Dune: Part Two — refusing wrong-title post" (the .gp hop served a
//   search page whose results did not match, while the same flow from the
//   sandbox matched the post at score>100 and minted 3 cards). PRIMARY_BASE
//   re-pinned to the canonical .vet (wp-json validated live, same WP shape,
//   same slug grammar) — the redirect hop is skipped entirely and the
//   tracker ladder still rides the same wp-json validation probe.
//
//   POST SHAPE — two generations measured:
//     • Series/anime/drama posts: quality sections as h3/h4 headings
//       ("Season 1 Single Episodes 720p [500MB/E]", "Season 1 [Hindi Dubbed
//       (ORG) Multi-Audio] 1080p WEB-DL x264 [1.2GB/E]", "Season 2 Episode 01
//       [Japanese With Subtitles] 1080p WEB-DL [450MB/E]") with mdrive.sbs/
//       mdisk/<id> links under each ("⚡ Episode Links", "⚡ Batch/Zip [2.1GB]").
//     • Movie posts: bare "Download Now" mdrive links (no quality headings);
//       the quality lives INSIDE the mdrive page title.
//
//   MDRIVE PAGES ("NEX DRIVE", mdrive.sbs/mdisk/<id>) — the page title IS the
//   release line: "Madden (2026) {Hindi-English} 1080p AMZN WEB-DL x264
//   [2.6GB]", "Dune: Part Two (2024) {Hindi-English} 2160p", "The Remarried
//   Empress (2026) [Ep06 Added] Season 1 Single Episodes 720p [500MB/E]".
//   Series pages carry explicit "-:Episodes: N:-" markers (measured 8 on
//   Remarried Empress, 12 on Solo Leveling S1), each followed by that
//   episode's mirror buttons.
//
//   HOSTER FAMILIES (per mdrive page, measured) and verdicts:
//     - hubcloud.mov/drive/<id>  → SHIPS as a hub card; play-time resolution
//       PROVEN with the addon's own HubCloud extractor on the live pages
//       (measured: FSLv2 R2 + FSL R2-signed + PixelDrain rows; the R2 file
//       served Range 206 with real EBML/matroska bytes). The hubcloud page
//       title carries the full SxxExx release filename, so play-time
//       enrichment (filename grammar) lights every standing badge.
//     - fastdl.beer/embed(.php)?download=<id> ("G-Direct [Instant]") →
//       resolved SERVER-SIDE to the video-downloads.googleusercontent.com
//       direct (measured live; same family/contract vegamovies.cjs resolves
//       since Task 210). Direct-play card, /range-proxy family.
//     - one.vegadrive.app/s/<token> ("V-Drive [Multi]") → the Task-187 2-hop
//       302 chain (one.vegadrive.me/d/<token>/pixeldrain under the skydrop
//       referer, rotating tokens handled) → pixeldrain direct. Fallback rung.
//     - gdflix.vip/file/<id> → SHIPS only when a print/episode has NO
//       hubcloud link (fallback rung — play-time HubExtractor gdflix
//       resolver, Task 209). On the measured drivebot-only page shape the
//       resolver answers [] honestly (drivebot.sbs DNS-dead from datacenter);
//       the card vanishes rather than playing dead.
//     - vcloud.my / filebee.live (+ filepress.*) → Cloudflare "Just a
//       moment" managed challenge from datacenter (measured 403 both) —
//       the documented unpassable class (Task 29). NEVER ship.
//     - dgdrive.pro (DropGalaxy) → dropped without a resolvable final
//       (known dead-for-datacenter class). NEVER ship.
//     - nexdrive.lol/genx… bridges → the vegamovies nexdrive bridge family;
//       movies4u pages that carry fastdl/vegadrive directly never need it.
//
//   GENERATIONS (coverage honesty): older posts (Dune Part Two 2024) carry
//   ONLY the CF-dead vcloud/filebee pair → the lane ships an honest zero for
//   those titles (nothing invented). Newer posts carry fastdl (Madden), the
//   newest carry hubcloud+gdflix (Possible Love 2026, Remarried Empress,
//   Solo Leveling). 2160p/4K prints exist on the site (Dune 2160p page
//   measured) but print availability is per-title upstream truth.
//
//   METADATA — every card field parses from the site's own text (mdrive
//   title, section heading, hubcloud filename at play time): height rungs,
//   size ([2.6GB] / [500MB/E]), sourceType (WEB-DL/BluRay/HDTV/HDTC),
//   codec (x264/x265/HEVC/10Bit), audio languages ({Hindi-English},
//   [Hindi ORG. + English], Multi-Audio, Korean/Japanese/Tamil…), subtitle
//   markers (ESub/MSub). Nothing hardcoded, nothing invented.

'use strict';

const { fetchWithCurlGuarded, isChallengeBody } = require('../utils/cf-fetch.cjs');
const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs');
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
const { boundedFetchText } = require('../utils/bounded-read.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const PROVIDER_NAME = 'Movies4u';
// Task 607: .gp 301s every route to movies4u.vet now — pin the CANONICAL so
// Render skips the redirect hop whose search page misbehaved (measured
// "No confident match" on prod vs a clean local match on the same flow).
// Task 661 (2026-12-07): .vet now 301s → movies4u.fly (measured), and the
// tracker's mapping (new10.movies4u.garden) is a STALE mirror — its wp-json
// search for "inception" returns an unrelated post and its posts carry no
// mdrive links (the prod-audit "no mdrive links on post" zero). movies4u.fly
// verified live from sandbox: wp-json search 200 returning the real post,
// post page carries href="https://mdrive.sbs/mdisk/<id>" anchors in exactly
// the MDRIVE_RE shape. Pin the measured-live canonical.
const PRIMARY_BASE = 'https://movies4u.fly';
const DOMAINS_URL = 'https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json';

// Task 663 measured on prod 1.9.483: the Render-geo cache-busted search legs
// (Task 661 ②) can consume ~20s alone; the old 26s deadline left the post
// phase starved (the post loop's -6s guard broke before ANY post page was
// fetched → the zip-only second pass never even armed → honest zero without
// its log). 32s fits the 35s per-source scrape timeout (StreamResolver
// SOURCE_TIMEOUT_MS) with the same -6s guards intact.
const SWEEP_DEADLINE_MS = 32000;
let _sweepDeadline = Infinity;

// ─── transport (kdramain law: fetch → curl fallback, challenge-guarded) ─────

let _transportLog = [];
function logTransport(msg) {
  _transportLog.push(msg);
  if (_transportLog.length > 14) _transportLog.shift();
}
function resetLog() { _transportLog = []; }

async function fetchText(url, opts) {
  const o = opts || {};
  const headers = {
    'User-Agent': UA,
    'Accept': o.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (o.referer) headers['Referer'] = o.referer;
  const challengeHit = { v: false };
  try {
    assertPublicProbeEntry(url);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), o.timeoutMs || 12000);
    const res = await fetch(url, { headers, signal: ctl.signal, redirect: o.followRedirect === false ? 'manual' : 'follow' });
    if (o.followRedirect === false) {
      clearTimeout(t);
      // manual mode: caller inspects status/location itself
      assertPublicFinalHopUrl(res && res.url);
      return { status: res.status, location: res.headers.get('location') || '', url: res.url || url };
    }
    clearTimeout(t);
    assertPublicFinalHopUrl(res && res.url);
    if (res.ok) {
      const body = await boundedFetchText(res);
      if (body && !isChallengeBody(body)) return body;
      logTransport(`challenge/empty ${new URL(url).host}`);
      challengeHit.v = true;
      // Task 661: challenge/empty on the fetch rung FALLS THROUGH to the curl
      // rung below (was: return null — the fallback never ran for the exact
      // class it exists for; movies4u.fly CF-challenges node-fetch with 403
      // while answering curl 200, measured 2026-12-07).
    } else {
      logTransport(`HTTP ${res.status} ${new URL(url).host}`);
      // only the CF challenge statuses justify the curl rung; other errors
      // (404/5xx non-CF) are honest nulls
      if (res.status !== 403 && res.status !== 503 && res.status !== 429) return null;
      challengeHit.v = true;
    }
  } catch {
    // network/DNS/abort class — curl rung below
  }
  if (!challengeHit.v && o.followRedirect === false) return null;
  // curl fallback — the CF JA3 class
  if (o.followRedirect === false) return null;
  try {
    const r = await fetchWithCurlGuarded(url, { headers, timeoutMs: o.timeoutMs || 12000 });
    // Task 661: fetchWithCurlStatus resolves { status, text, bytes } — the old
    // r.body check read undefined and silently discarded every successful curl
    // rescue (the fallback was structurally dead; matches the Task-607-era
    // "prod No confident match vs clean local match" symptom).
    if (r && r.status === 200 && r.text && !isChallengeBody(r.text)) return r.text;
    logTransport(`curl ${r ? r.status : 'ERR'} ${new URL(url).host}`);
  } catch { /* honest zero */ }
  return null;
}

// curl-redirect-target tracer (the HubExtractor _curlRedirectTarget shape)
async function curlRedirectTarget(url, referer) {
  try {
    const headers = { 'User-Agent': UA, Accept: 'text/html,*/*' };
    if (referer) headers['Referer'] = referer;
    const args = ['-s', '-L', '-o', '/dev/null', '-w', '%{url_effective}', '--max-redirs', '6', '--max-time', '18'];
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
    args.push(url);
    const { execFile } = require('child_process');
    const out = await new Promise((resolve) => {
      execFile('curl', args, { timeout: 22000, maxBuffer: 65536 }, (err, stdout) => resolve(err ? null : String(stdout || '').trim()));
    });
    return out && /^https?:\/\//i.test(out) ? out : null;
  } catch {
    return null;
  }
}

function decodeWpEntities(s) {
  return String(s || '')
    .replace(/&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;/g, '"')
    .replace(/&#8211;|&ndash;/g, '–').replace(/&mdash;/g, '—')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#039;|&#x27;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&hellip;/g, '…')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── base resolution: primary + tracker candidate, validated by wp-json ────

const baseCache = { url: PRIMARY_BASE, ts: 0 };
async function validateBase(base) {
  const body = await fetchText(`${base}/wp-json/wp/v2/search?search=test&per_page=1`, { timeoutMs: 12000 });
  if (body) {
    try { if (Array.isArray(JSON.parse(body))) return true; } catch { /* fall to HTML probe */ }
  }
  // Task 661 prod evidence (2026-12-07): from Render egress CF can challenge
  // the /wp-json/ path only while /?s= HTML passes — a wp-json-only check
  // rejected the measured-live .fly and the stale tracker mirror won
  // (prod matched a .garden-only post). Widen to the SAME probe searchPosts
  // itself falls back to: an /?s= page with at least one post-slug link.
  const html = await fetchText(`${base}/?s=test`, { timeoutMs: 12000 });
  if (!html) return false;
  WP_ENTITY_TITLE_RE.lastIndex = 0;
  return WP_ENTITY_TITLE_RE.test(html);
}

async function getBase() {
  const now = Date.now();
  if (now - baseCache.ts < 3600000) return baseCache.url;
  // tracker candidate (untrusted upstream data — https + public-egress guarded)
  let trackerHit = null;
  try {
    const r = await fetch(DOMAINS_URL, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
    if (r.ok) {
      const j = await r.json();
      if (j && j.movies4u && /^https:\/\//.test(j.movies4u)) {
        const u = new URL(j.movies4u);
        const guard = require('../utils/egress-guard.cjs');
        if (guard.isPublicHttpUrl(u)) {
          try { await guard.assertPublicDns(u.hostname); trackerHit = j.movies4u.replace(/\/+$/, ''); } catch { trackerHit = null; }
        }
      }
    }
  } catch { /* tracker unreachable — candidates below still apply */ }
  const candidates = [...new Set([PRIMARY_BASE, trackerHit].filter(Boolean))];
  for (const c of candidates) {
    if (await validateBase(c)) { baseCache.url = c; baseCache.ts = now; return c; }
    logTransport(`base dead: ${c}`);
  }
  baseCache.ts = now; // do not hammer — re-validate after the window
  return baseCache.url;
}

// ─── discovery: WP REST search with /​?s= HTML fallback ─────────────────────

const WP_ENTITY_TITLE_RE = /<h2[^>]*>\s*<a[^>]+href="(https?:\/\/[^"]+?\/(?:[a-z0-9]+-)+[a-z0-9]+\/)"[^>]*>([\s\S]*?)<\/a>/gi;

async function searchPosts(base, query) {
  // Task 661 (2026-12-07): Render's CF edge answered CACHED search responses
  // in 34ms whose content differed from the origin (a post that only the
  // content-search index carries; an edge-pop copy missing newer posts).
  // Cache-bust both legs (WP ignores unknown query params — CF cache keys
  // include the full query string), and MERGE the wp-json (title search) and
  // /?s= (content search) result sets instead of letting the first non-empty
  // leg win — the two indexes disagree measurably.
  const bust = `&_sw=${Date.now()}`;
  const out = [];
  const seenUrls = new Set();
  const push = (title, url) => {
    if (!title || !url || seenUrls.has(url)) return;
    if (!/\/[a-z0-9-]+\/$/.test(url) || /\/(category|tag|page|author)\//.test(url)) return;
    seenUrls.add(url);
    out.push({ title, url });
  };
  // 1. WP REST search (measured 200 on both family domains)
  const j = await fetchText(`${base}/wp-json/wp/v2/search?search=${encodeURIComponent(query)}&per_page=12${bust}`, {
    timeoutMs: 12000, accept: 'application/json',
  });
  if (j) {
    try {
      const arr = JSON.parse(j);
      if (Array.isArray(arr)) {
        for (const it of arr) push(decodeWpEntities(it.title || ''), String(it.url || ''));
      }
    } catch { /* fall through to HTML search */ }
  }
  // 2. classic /?s= page (server-rendered WP h2 post links — content search)
  const html = await fetchText(`${base}/?s=${encodeURIComponent(query)}${bust}`);
  if (html) {
    WP_ENTITY_TITLE_RE.lastIndex = 0;
    let m;
    while ((m = WP_ENTITY_TITLE_RE.exec(html))) push(decodeWpEntities(m[2]), m[1]);
  }
  return out;
}

// ─── title scoring (vegamovies shared class, Task 24/154) ──────────────────

function normalizeTitleForMatch(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^download\s+/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
    .replace(/\b(480p|720p|1080p|1440p|2160p|4k|web-?dl|web-?rip|bluray|bdrip|brrip|hdtv|hdrip|hdrtc|hdtc|pre-?dvd|camrip|hevc|x264|x265|h265|10bit|60fps|dual[\s-]?audio|multi[\s-]?audio|multi[\s-]?audio|esub?s?|msub?s?|hindi|english|tamil|telugu|malayalam|kannada|punjabi|bengali|korean|japanese|chinese|dubbed|org|original|audio|with|subs|subtitles|season|complete|added|imax|uhd|hdr10\+?|dv|full|movie|hd|netflix|primevideo|amazon|hotstar|zee5|sonyliv|jiocinema)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function scoreCandidate(requestedTitle, requestedYear, postTitle, isTV, requestedSeason) {
  const tNorm = normalizeTitleForMatch(requestedTitle);
  const pNorm = normalizeTitleForMatch(postTitle);
  if (!tNorm || !pNorm) return 0;
  const tTok = new Set(tNorm.split(' '));
  const pTok = pNorm.split(' ');
  if (pTok.length === 0) return 0;
  const overlap = pTok.filter((w) => tTok.has(w)).length;
  const ratio = overlap / Math.max(1, tTok.size);
  const contained = pNorm.includes(tNorm) || tNorm.includes(pNorm);
  let score = contained ? 0.6 + 0.4 * ratio : ratio;
  const years = (postTitle.match(/(19|20)\d{2}/g) || []).map(Number);
  if (requestedYear && years.length) {
    if (years.some((y) => Math.abs(y - requestedYear) <= 1)) score += 0.25;
    else score -= 0.3;
  }
  const seriesLike = /\b(seasons?\s*\d|s\d{1,2}\s*[–—-]|episode\s*\d|s\d{1,2}e\d{1,3}|\bep\d+\b|complete\s+(anime\s+)?(web\s+)?series|web[- ]?series|tv[- ]?show)\b/i.test(String(postTitle || ''));
  if (isTV) score += seriesLike ? 0.2 : -0.15;
  else if (seriesLike) score -= 0.1;
  if (isTV && requestedSeason) {
    const seasonNums = new Set();
    for (const m of String(postTitle || '').matchAll(/seasons?\s*(\d{1,2})\s*(?:[–—-]\s*(\d{1,2}))?/gi)) {
      const a = parseInt(m[1], 10);
      const b = m[2] ? parseInt(m[2], 10) : a;
      if (a >= 1 && a <= 50) for (let i = a; i <= Math.min(b, a + 40); i++) seasonNums.add(i);
    }
    for (const m of String(postTitle || '').matchAll(/\bs(\d{1,2})e\d{1,3}\b/gi)) {
      seasonNums.add(parseInt(m[1], 10));
    }
    if (seasonNums.size > 0) {
      if (seasonNums.has(parseInt(requestedSeason, 10))) score += 0.35;
      else score -= 0.4;
    }
  }
  return Math.max(0, Math.min(1.25, score));
}

function pickBestPost(searchResults, info, isTV, requestedSeason) {
  const posts = pickBestPosts(searchResults, info, isTV, requestedSeason, 1);
  return posts[0] || null;
}

// Task 596 (owner: "make sure to get all streams from all the servers and
// providers from those sources"): the site uploads the SAME title as several
// posts — the {Hindi-English} dual-audio post AND the Multi-Audio regional
// post (measured: Obsession matched "Dual Audio {Hindi-English}" while a
// separate multi-audio post exists). One post per resolve = the language
// variants on the other posts never surface (the "only 2-3 streams" class).
// Return EVERY confident post (score ≥ 0.6, strict title law unchanged),
// best-score first, capped so the 26s sweep stays bounded.
// Task 661: cap 2 → 4 — the search merge now surfaces every confident post
// (title+content indexes) and the mdrive-bearing variant ranked 3rd-4th on
// Render's edge view; each post resolve is deadline-bounded + mdrive-cached,
// so 4 stays inside the 22s wrapper budget (measured 0.5-1s per dead post).
function pickBestPosts(searchResults, info, isTV, requestedSeason, cap = 4) {
  const requestedYear = info.year ? parseInt(info.year, 10) : null;
  const scored = [];
  for (const r of searchResults || []) {
    const s = scoreCandidate(info.title, requestedYear, r.title, isTV, requestedSeason);
    if (s >= 0.6) scored.push({ r, s });
  }
  scored.sort((a, b) => b.s - a.s);
  const out = [];
  const seenTitles = new Set();
  for (const { r, s } of scored) {
    if (out.length >= cap) break;
    const key = String(r.title || '').toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    out.push(r);
  }
  return out;
}

// ─── TMDB info (same shape as the other lanes) ─────────────────────────────

const TMDB_API_KEY = '8476a7ab80ad76f0936744df0430e67c';

async function getTMDBInfo(tmdbId, type) {
  const isTV = type === 'tv' || type === 'series';
  const url = 'https://api.themoviedb.org/3/' + (isTV ? 'tv' : 'movie') + '/' + tmdbId +
    '?api_key=' + TMDB_API_KEY + '&append_to_response=external_ids';
  try {
    const j = await fetchText(url, { timeoutMs: 10000, accept: 'application/json' });
    if (!j) return null;
    const data = JSON.parse(j);
    return {
      title: (isTV ? data.name : data.title) || '',
      year: ((isTV ? data.first_air_date : data.release_date) || '').slice(0, 4),
      imdbId: (data.external_ids && data.external_ids.imdb_id) || data.imdb_id || null,
      genres: (data.genres || []).map((g) => g.id),
      originalLanguage: data.original_language || '',
    };
  } catch {
    return null;
  }
}

// ─── post page → mdrive links with their section labels ────────────────────

// A heading belongs to the mdrive links that FOLLOW it before the next
// heading (measured: h3/h4 sections on series posts; movie posts carry bare
// links under the single h1).
const MDRIVE_RE = /href="(https:\/\/mdrive\.sbs\/mdisk\/(\d+))"[^>]*>([\s\S]{0,160}?)<\/a>/gi;
const HEADING_RE = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;

function parsePostPage(html) {
  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
  const postTitle = decodeWpEntities(h1 || '');
  const items = [];
  // walk the html once: record heading positions, then pair each mdrive link
  // with the nearest heading ABOVE it (any level; the h1 wins when no section
  // heading sits above).
  const headings = [];
  HEADING_RE.lastIndex = 0;
  let hm;
  while ((hm = HEADING_RE.exec(html))) {
    const text = decodeWpEntities(hm[2]);
    if (text) headings.push({ at: hm.index, level: parseInt(hm[1], 10), text });
  }
  MDRIVE_RE.lastIndex = 0;
  let mm;
  while ((mm = MDRIVE_RE.exec(html))) {
    const anchor = decodeWpEntities(mm[3]);
    let above = null;
    for (const h of headings) {
      if (h.at < mm.index) above = h; else break;
    }
    items.push({
      mdriveId: mm[2],
      url: mm[1],
      anchor,
      section: above ? above.text : '',
    });
  }
  return { postTitle, items };
}

// ─── print parsing (mdrive title + section heading → real card fields) ─────

function parseHeight(text) {
  const s = String(text || '').toLowerCase();
  if (/\b2160p?\b|\b4k\b|\buhd\b/.test(s)) return 2160;
  if (/\b1440p?\b/.test(s)) return 1440;
  if (/\b1080p?\b/.test(s)) return 1080;
  if (/\b720p?\b/.test(s)) return 720;
  if (/\b480p?\b/.test(s)) return 480;
  if (/\b360p?\b/.test(s)) return 360;
  return null;
}

function parseSize(text) {
  const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*(GB|MB|KB)\b/i);
  return m ? `${m[1]}${m[2].toUpperCase()}` : null;
}

function parseCodec(text) {
  const s = String(text || '');
  const m = s.match(/\b(x26[45]|h\.?26[45]|hevc|avc|xvid|divx)\b/i);
  if (!m) return null;
  const t = m[1].toLowerCase();
  if (t === 'hevc' || t === 'x265' || t === 'h265' || t === 'h.265') return 'HEVC';
  if (t === 'x264' || t === 'h264' || t === 'h.264' || t === 'avc') return 'x264';
  return m[1].toUpperCase();
}

function parseBitDepth(text) {
  return /\b10\s?bit\b/i.test(String(text || '')) ? '10-bit' : null;
}

function parseSourceType(text) {
  const s = String(text || '').toLowerCase();
  if (/\bweb[\s-]?dl\b/.test(s)) return 'WEB-DL';
  if (/\bweb[\s-]?rip\b/.test(s)) return 'WEBRip';
  if (/\bbluray\b|\bbdrip\b|\bbd[\s-]?remux\b|\bremux\b/.test(s)) return 'BluRay';
  if (/\bhdtc\b|\bhd[\s-]?tc\b/.test(s)) return 'HDTC';
  if (/\bpre-?dvd\b|\bdvdscr\b/.test(s)) return 'PreDVD';
  if (/\bcamrip\b|\b hdcam\b|\bhdts\b|\bts\b(?!\w)/.test(s)) return 'CAM';
  if (/\bhdtv\b/.test(s)) return 'HDTV';
  return null;
}

// The site's language conventions, measured:
//   {Hindi-English} / [Hindi ORG. + English] / Dual Audio [Hindi + Telugu] /
//   Multi-Audio / Multi Audio / [Japanese With Subtitles] / Punjabi / Malayalam
// Returns lowercase BCP47-ish codes (the §10 release parser + wrapper map them).
function parseLanguages(text) {
  const s = String(text || '');
  const out = [];
  const push = (code) => { if (code && !out.includes(code)) out.push(code); };
  if (/multi[\s-]?audio|multi audio/i.test(s)) push('multi');
  const LANGS = [
    ['hindi', 'hi'], ['english', 'en'], ['tamil', 'ta'], ['telugu', 'te'],
    ['malayalam', 'ml'], ['kannada', 'kn'], ['punjabi', 'pa'], ['bengali', 'bn'],
    ['bangla', 'bn'], ['marathi', 'mr'], ['gujarati', 'gu'], ['odia', 'or'],
    ['urdu', 'ur'], ['korean', 'ko'], ['japanese', 'ja'], ['chinese', 'zh'],
    ['spanish', 'es'], ['french', 'fr'], ['german', 'de'], ['arabic', 'ar'],
    ['turkish', 'tr'], ['thai', 'th'], ['indonesian', 'id'], ['nepali', 'ne'],
  ];
  // explicit pair/group forms first: {Hindi-English}, [Hindi ORG. + English],
  // [Hindi + Telugu], (Hindi+English)
  const group = s.match(/[{[(]([^\]}()]{3,80}?)[\]})]/g) || [];
  for (const g of group) {
    for (const [word, code] of LANGS) {
      if (new RegExp(`\\b${word}\\b`, 'i').test(g)) push(code);
    }
  }
  // bare heading forms over the WHOLE context ("English Korean Tamil Telugu"
  // outside brackets on the Possible Love post, "Hindi Dubbed", "Punjabi Full
  // Movie", "Japanese With Subtitles") — the Task-571 law applies: a language
  // token directly bound to a sub/subtitle marker is NOT an audio claim
  // ("English Subtitles" must not stamp en audio).
  const bareScan = s.replace(/\b(hindi|english|tamil|telugu|malayalam|kannada|punjabi|bengali|bangla|marathi|gujarati|odia|urdu|korean|japanese|chinese|spanish|french|german|arabic|turkish|thai|indonesian|nepali)[\s._-]*(?:subs?|subtitles?|subbed)\b/gi, ' ');
  for (const [word, code] of LANGS) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(bareScan)) push(code);
  }
  if (/dual[\s-]?audio/i.test(s) && !out.includes('multi') && out.length >= 2) push('multi');
  return out;
}

function parseSubMarker(text) {
  const s = String(text || '');
  if (/\bmsubs?\b/i.test(s)) return 'MSubs';
  if (/\besubs?\b|\bwith subtitles\b|\benglish subtitles\b/i.test(s)) return 'ESubs';
  return null;
}

function parseSeasonToken(text) {
  const s = String(text || '');
  const m = s.match(/\bseasons?\s*(\d{1,2})\b/i) || s.match(/\bs(\d{1,2})\s*(?:[–—-]|e\b)/i);
  return m ? parseInt(m[1], 10) : null;
}

// ─── mdrive page resolution (cached, bounded) ──────────────────────────────

const EPISODE_MARK_RE = /-:\s*Episodes?\s*:\s*(\d{1,3})\s*:-/gi;
const FAMILY_RES = {
  hubcloud: /https?:\/\/hubcloud\.[a-z.]+\/drive\/[A-Za-z0-9]+/gi,
  gdflix: /https?:\/\/[a-z0-9.]*gdflix\.[a-z.]+\/(?:file|d)\/[A-Za-z0-9]+/gi,
  fastdl: /https?:\/\/fastdl\.(?:beer|zip)\/embed(?:\.php)?\?download=[A-Za-z0-9]+/gi,
  vegadrive: /https?:\/\/one\.vegadrive\.app\/s\/[A-Za-z0-9]+/gi,
};

const mdriveCache = new Map(); // mdriveId → { parsed, ts }
const MDRIVE_TTL = 30 * 60 * 1000;
const MDRIVE_MAX = 120;

function mdriveCacheGet(id) {
  const v = mdriveCache.get(id);
  if (v && Date.now() - v.ts < MDRIVE_TTL) return v;
  if (v) mdriveCache.delete(id);
  return null;
}
function mdriveCacheSet(id, parsed) {
  if (mdriveCache.size >= MDRIVE_MAX) mdriveCache.delete(mdriveCache.keys().next().value);
  mdriveCache.set(id, { parsed, ts: Date.now() });
}

// Parse one mdrive page into its print identity + per-episode link groups.
// `postTitle` (the post H1) is a FALLBACK context only: the site prints the
// shared sourceType/codec/language line on the post head ("… WEB-DL Multi
// Audio [Hindi ORG. + English Korean Tamil Telugu] …") while per-print
// mdrive titles sometimes carry just the height+size. Height/size stay
// print-level (a 720p print must never inherit the H1's 480p|720p|1080p
// ladder) — only post-level claims fall through.
async function fetchMdrivePrint(mdriveId, sectionLabel, postTitle) {
  const cached = mdriveCacheGet(mdriveId);
  if (cached) return cached.parsed;
  const html = await fetchText(`https://mdrive.sbs/mdisk/${mdriveId}`, { referer: 'https://movies4u.fly/' });
  if (!html) return null;
  const rawTitle = decodeWpEntities((html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '')
    .replace(/\s*[–-]\s*NEX DRIVE\s*$/i, '')
    .replace(/\s*[–-]\s*Vega Drive\s*$/i, '')
    .trim();
  // episode markers → groups (order-of-appearance; links BETWEEN marker N and
  // marker N+1 belong to episode N — measured on Remarried Empress + Solo)
  const marks = [];
  EPISODE_MARK_RE.lastIndex = 0;
  let em;
  while ((em = EPISODE_MARK_RE.exec(html))) marks.push({ ep: parseInt(em[1], 10), at: em.index });
  const links = [];
  for (const [family, re] of Object.entries(FAMILY_RES)) {
    re.lastIndex = 0;
    let fm;
    while ((fm = re.exec(html))) {
      // which episode marker sits directly above this link?
      let ep = null;
      for (const mk of marks) {
        if (mk.at < fm.index) ep = mk.ep; else break;
      }
      links.push({ family, url: fm[0], ep });
    }
  }
  const printCtx = rawTitle + ' ' + (sectionLabel || '');
  const fullCtx = printCtx + ' ' + (postTitle || '');
  const parsed = {
    id: mdriveId,
    title: rawTitle,
    section: sectionLabel || '',
    height: parseHeight(rawTitle) || parseHeight(sectionLabel),
    size: parseSize(rawTitle) || parseSize(sectionLabel),
    codec: parseCodec(printCtx) || parseCodec(postTitle),
    bitDepth: parseBitDepth(printCtx) || parseBitDepth(postTitle),
    sourceType: parseSourceType(printCtx) || parseSourceType(postTitle),
    languages: parseLanguages(fullCtx),
    subMarker: parseSubMarker(printCtx) || parseSubMarker(postTitle),
    season: parseSeasonToken(rawTitle) || parseSeasonToken(sectionLabel),
    episodic: marks.length > 0,
    links,
  };
  mdriveCacheSet(mdriveId, parsed);
  return parsed;
}

// ─── direct finals: fastdl → googleusercontent (vegamovies Task-210 family) ─

async function resolveFastdlDirect(fastdlUrl) {
  // measured shape: the embed page embeds dl.php?link=https://video-downloads.
  // googleusercontent.com/… (sandbox + the Task-210 contract agree)
  const html = await fetchText(fastdlUrl, { referer: 'https://mdrive.sbs/' });
  if (!html) return null;
  const m = html.match(/https:\/\/(?:video-downloads\.)?googleusercontent\.com\/[A-Za-z0-9_-]{20,}/);
  return m ? m[0] : null;
}

// ─── vegadrive 2-hop chain (Task-187 mechanics, measured on this family) ────

const vegaPdCache = new Map(); // token → { pdId, ts }
const VEGA_TTL = 30 * 60 * 1000;
const VEGA_MAX = 120;

function vegaCacheGet(token) {
  const v = vegaPdCache.get(token);
  if (v && Date.now() - v.ts < VEGA_TTL) return v;
  if (v) vegaPdCache.delete(token);
  return null;
}

async function resolveVegadrivePixeldrain(token) {
  const cached = vegaCacheGet(token);
  if (cached) return cached.pdId || null;
  let pdId = null;
  let url = 'https://one.vegadrive.me/d/' + token + '/pixeldrain';
  let ref = 'https://one.vegadrive.me/d/' + token + '/skydrop';
  for (let hop = 0; hop < 5; hop++) {
    if (Date.now() > _sweepDeadline - 3000) break;
    const r = await fetchText(url, { referer: ref, followRedirect: false, timeoutMs: 12000 });
    if (!r || typeof r !== 'object') break;
    const loc = String(r.location || '');
    const locM = loc.match(/pixeldrain\.com\/u\/([A-Za-z0-9]+)/i);
    if (locM) { pdId = locM[1]; break; }
    if (r.status >= 300 && r.status < 400 && loc) {
      const next = new URL(loc, url).href;
      const rot = next.match(/one\.vegadrive\.(?:me|app)\/s\/([A-Za-z0-9]+)/i);
      if (rot && rot[1] !== token) {
        url = 'https://one.vegadrive.me/d/' + rot[1] + '/pixeldrain';
        ref = 'https://one.vegadrive.me/d/' + rot[1] + '/skydrop';
        continue;
      }
      url = next;
      continue;
    }
    break; // final page without a pixeldrain redirect — honest null
  }
  if (vegaPdCache.size >= VEGA_MAX) vegaPdCache.delete(vegaPdCache.keys().next().value);
  vegaPdCache.set(token, { pdId, ts: Date.now() });
  return pdId;
}

// ─── the sweep ──────────────────────────────────────────────────────────────

const QUALITY_RANK = { 2160: 0, 1440: 1, 1080: 2, 720: 3, 480: 4, 360: 5 };

async function getStreams(tmdbId, type, season, episode, opts) {
  const o = opts || {};
  resetLog();
  _sweepDeadline = Date.now() + SWEEP_DEADLINE_MS;
  const t0 = Date.now();
  const isTV = type === 'tv' || type === 'series';
  console.log(`[movies4u] Request: tmdb=${tmdbId} type=${type}` + (isTV ? ` S${season}E${episode}` : ''));

  const info = await getTMDBInfo(tmdbId, type);
  if (!info || !info.title) { console.log('[movies4u] TMDB fetch failed'); return []; }
  console.log(`[movies4u] TMDB: ${info.title}${info.year ? ` (${info.year})` : ''}`);

  const base = await getBase();

  // 1. search (query ladder: full title → short title before the colon).
  //    Task 596: EVERY confident post resolves (the multi-audio posts live on
  //    separate URLs — one-post-per-resolve was the missing-variants class).
  let pickedPosts = pickBestPosts(await searchPosts(base, info.title), info, isTV, season);
  if (!pickedPosts.length) {
    const shortTitle = info.title.split(/[:–—-]/)[0].trim();
    if (shortTitle && shortTitle.toLowerCase() !== info.title.toLowerCase()) {
      pickedPosts = pickBestPosts(await searchPosts(base, shortTitle), info, isTV, season);
      if (pickedPosts.length) console.log(`[movies4u] Short-title fallback "${shortTitle}" matched`);
    }
  }
  if (!pickedPosts.length) {
    console.log(`[movies4u] No confident match for "${info.title}" — refusing wrong-title post (${Date.now() - t0}ms) [transport: ${_transportLog.join(' | ')}]`);
    return [];
  }
  for (const p of pickedPosts) console.log(`[movies4u] Matched post: ${p.title.slice(0, 70)}`);

  // 2. post pages → mdrive prints (all matched posts, deduped by mdriveId)
  const printable = [];
  const postTitles = [];
  const seenPostIds = new Set();
  const zipDeferred = []; // Task 662: movie zip-row prints, second-chance pass
  for (const post of pickedPosts) {
    if (Date.now() > _sweepDeadline - 6000) break;
    const postHtml = await fetchText(post.url, { referer: base + '/' });
    if (!postHtml) { console.log('[movies4u] post fetch failed'); continue; }
    const { postTitle, items } = parsePostPage(postHtml);
    if (!items.length) {
      // Task 661 rider: movies4u is a geo-routed mirror network — Render's
      // edge sees a different origin DB than sandbox (measured 2026-12-07:
      // sandbox wp-json+sitemap carry ONE Inception post with mdrive; Render
      // matched a BluRay-4K post that does not exist on sandbox's origin).
      // Log the post's distinct link hosts so the live DB's hoster family is
      // diagnosable from telemetry alone.
      const hosts = [...new Set([...String(postHtml || '').matchAll(/href="https?:\/\/([^/"']+)/g)]
        .map((x) => x[1]).filter((h) => !/movies4u\.|wp\.|gstatic|googleusercontent|imgur|gravatar|fonts\./i.test(h)))].slice(0, 8);
      console.log(`[movies4u] no mdrive links on post — honest zero [hosts: ${hosts.join(', ') || 'none'}]`);
      continue;
    }
    postTitles.push(postTitle);
    for (const it of items) {
      // Task 662: zip/batch anchors split by type. Series keep the blanket
      // skip (season packs are genuine multi-file archives). Movies DEFER the
      // zip rows: the Render-geo live DB serves movie posts whose mdrive rows
      // are ALL zip-labeled ("… Zip File Download") and the blanket skip
      // hard-zeroed every movie on prod while the sandbox DB kept working.
      // Deferred zip prints get ONE bounded second pass below (cap 3, only
      // when nothing else resolved) — fetchMdrivePrint + the family parser
      // decide: a real zip archive yields no family links and honest zero;
      // a mislabeled quality row yields real cards through the same pipeline.
      if (/batch|zip/i.test(it.anchor)) {
        if (isTV) continue;
        if (seenPostIds.has(it.mdriveId)) continue;
        seenPostIds.add(it.mdriveId);
        zipDeferred.push(it);
        continue;
      }
      if (seenPostIds.has(it.mdriveId)) continue;
      seenPostIds.add(it.mdriveId);
      printable.push(it);
    }
  }
  // Task 662 second pass: zip-only movie zero path. Cap 3, deadline-guarded
  // (needs ≥6s left), never runs when plain rows already resolved, never runs
  // for series. mdriveCache (30min TTL) dedupes repeat probes.
  if (!printable.length && !isTV && zipDeferred.length) {
    const tries = zipDeferred.slice(0, 3);
    console.log(`[movies4u] zip-only movie post — attempting ${tries.length} zip print(s) (Task 662)`);
    for (const it of tries) {
      if (Date.now() > _sweepDeadline - 6000) break;
      printable.push(it);
    }
  }
  if (!printable.length) { console.log('[movies4u] only batch/zip packs on posts — honest zero'); return []; }

  // 3. resolve the mdrive prints (deadline-bounded; quality-ranked after)
  const prints = [];
  const seenIds = new Set();
  for (const it of printable) {
    if (Date.now() > _sweepDeadline - 4000) break;
    if (seenIds.has(it.mdriveId)) continue;
    seenIds.add(it.mdriveId);
    const p = await fetchMdrivePrint(it.mdriveId, it.section, postTitles[0] || '');
    if (p && p.height) prints.push(p);
  }
  if (!prints.length) { console.log(`[movies4u] no resolvable prints (${Date.now() - t0}ms)`); return []; }

  // 4. season filter for series: a print matches when its OWN season token
  //    (mdrive title or section heading) equals the request; prints with NO
  //    season token match season-1 requests only (the post's sections would
  //    have said "Season 2" otherwise — measured convention).
  const wantSeason = isTV && season ? parseInt(season, 10) : null;
  const selected = [];
  for (const p of prints) {
    if (!isTV) { selected.push(p); continue; }
    if (p.season != null) {
      if (wantSeason != null && p.season === wantSeason) selected.push(p);
    } else if (wantSeason == null || wantSeason === 1) {
      selected.push(p);
    }
  }
  if (!selected.length) { console.log(`[movies4u] no print for S${season} — honest zero`); return []; }

  // 5. per print → cards (highest quality first; 3-wide resolution concurrency)
  selected.sort((a, b) => (QUALITY_RANK[a.height] ?? 99) - (QUALITY_RANK[b.height] ?? 99));
  const results = [];
  const wantEpisode = isTV && episode ? parseInt(episode, 10) : null;
  let idx = 0;
  const CONCURRENCY = 3;

  const resolveOne = async (p) => {
    const out = [];
    // episode gate: episodic prints ship ONLY the requested episode (the
    // -:Episodes: N:- markers are authoritative); non-episodic prints are
    // movie/whole-print files.
    let links = p.links;
    if (isTV && wantEpisode != null) {
      if (p.episodic) {
        links = p.links.filter((l) => l.ep === wantEpisode);
        if (!links.length) {
          console.log(`[movies4u]   ${p.height}p: episode ${wantEpisode} not in pack (honest)`);
          return out;
        }
      } else if (p.season != null && p.season !== wantSeason) {
        return out;
      }
    }
    // dedupe by family+url (mirror repetition measured)
    const seen = new Set();
    links = links.filter((l) => {
      if (seen.has(l.url)) return false;
      seen.add(l.url);
      return true;
    });
    const hub = links.filter((l) => l.family === 'hubcloud');
    const fast = links.filter((l) => l.family === 'fastdl');
    const vega = links.filter((l) => l.family === 'vegadrive');
    const gdf = links.filter((l) => l.family === 'gdflix');

    const baseFields = () => ({
      quality: `${p.height}p`,
      size: p.size || undefined,
      codec: p.codec || undefined,
      bitDepth: p.bitDepth || undefined,
      sourceType: p.sourceType || undefined,
      languages: p.languages,
      subMarker: p.subMarker || undefined,
      releaseName: [p.title, p.section].filter(Boolean).join(' · '),
      season: p.season != null ? p.season : (isTV ? (wantSeason || 1) : undefined),
      episode: isTV ? wantEpisode : undefined,
      height: p.height,
    });

    // Task 596: ship the DIRECT row AND the hub page card BOTH (owner:
    // "get all streams from all the servers and providers"). fastdl resolves
    // server-side to a googleusercontent direct (instant play); the hubcloud
    // page card fans out to its own hosters at play time (FSL/PixelDrain
    // finals, proven) — two independent delivery paths per print.
    // vegadrive/gdflix stay fallback-only (only when neither row exists).
    const fastDirect = [];
    for (const f of fast) {
      if (Date.now() > _sweepDeadline - 2500) break;
      const id = (f.url.match(/download=([A-Za-z0-9]+)/) || [])[1];
      if (!id) continue;
      const direct = await resolveFastdlDirect(f.url);
      if (direct) {
        fastDirect.push({ ...baseFields(), url: direct, family: 'fastdl', label: 'G-Direct' });
        break; // one direct row per print is enough (same file)
      }
    }
    out.push(...fastDirect);
    // hubcloud — the play-time hub rung (proven: FSLv2/FSL/PixelDrain rows)
    for (const h of hub) {
      out.push({ ...baseFields(), url: h.url, family: 'hubcloud', label: 'Hub-Cloud' });
      break; // one hub card per print (the extractor fans its own servers)
    }
    // vegadrive — the pixeldrain fallback rung (2-hop chain, measured)
    if (!out.length) {
      for (const v of vega) {
        if (Date.now() > _sweepDeadline - 2500) break;
        const token = (v.url.match(/\/s\/([A-Za-z0-9]+)/) || [])[1];
        if (!token) continue;
        const pdId = await resolveVegadrivePixeldrain(token);
        if (pdId) {
          out.push({ ...baseFields(), url: `https://pixeldrain.com/api/file/${pdId}`, family: 'vegadrive', label: 'V-Drive' });
          break;
        }
      }
    }
    // gdflix — the last fallback rung (only when NO hubcloud exists for the
    // print/episode; the Task-209 resolver answers honestly on dead shapes)
    if (!out.length && !hub.length) {
      for (const g of gdf) {
        out.push({ ...baseFields(), url: g.url, family: 'gdflix', label: 'GDFlix' });
        break;
      }
    }
    return out;
  };

  const workers = [];
  async function pool() {
    while (idx < selected.length) {
      const my = idx++;
      try {
        const rows = await resolveOne(selected[my]);
        for (const r of rows) results.push(r);
      } catch { /* honest skip */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, selected.length) }, pool));

  results.sort((a, b) => (QUALITY_RANK[a.height] ?? 99) - (QUALITY_RANK[b.height] ?? 99));
  console.log(`[movies4u] ✅ ${results.length} card(s) in ${Date.now() - t0}ms` +
    (_transportLog.length ? ` | transport: ${_transportLog.slice(0, 4).join('; ')}` : ''));
  return results;
}

module.exports = { getStreams, searchPosts, scoreCandidate, pickBestPost, parsePostPage, fetchMdrivePrint, getTMDBInfo, parseHeight, parseLanguages, PROVIDER_NAME };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('Movies4u lane (Task 595). Usage: node movies4u.cjs <tmdbId> <movie|tv> [season] [episode]');
    process.exit(1);
  }
  getStreams(args[0], args[1] || 'movie', args[2] || null, args[3] || null)
    .then((s) => {
      console.log('\n=== cards ===');
      if (!s.length) return console.log('No cards.');
      s.forEach((x, i) => console.log(`${i + 1}. ${x.quality} ${x.sourceType || ''} ${x.codec || ''} ${x.size || ''} [${(x.languages || []).join(',')}] ${x.family}\n   ${String(x.url).slice(0, 110)}`));
    })
    .catch((e) => { console.error('FATAL', e); process.exit(1); });
}
