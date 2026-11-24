// MoviesDrive (new3.moviesdrive.christmas) — Direct Stream Extractor v3
// =========================================================================
// Returns direct playable MKV streams up to 4K via Cloudflare workers /
// Google's video-downloads.googleusercontent.com CDN.
//
// REVERSE-ENGINEERED CHAIN (verified live with got-scraping):
//   1. TMDB lookup → title + IMDB ID
//   2. Search MoviesDrive via /search.php (Typesense backend)
//   3. Fetch movie/TV page → extract hubcloud.cx links + base64-encoded quality
//   4. Visit hubcloud.cx page → get fresh FROM_AC_TOKEN
//   5. Call hubcloud.cx API: ?api=search&q=<title> <quality>p → file list
//   6. Pick best file → fetch /drive/{fileId} page → extract gamerxyt URL
//   7. Visit gamerxyt.com → find pixel.hubcloud.cx URL (and/or pixeldrain.dev URL)
//   8. Follow pixel.hubcloud.cx → pixel.<name>.workers.dev → gamerxyt.com/dl.php
//      → final URL is video-downloads.googleusercontent.com (DIRECT MKV)
//
// PLAYABILITY:
//   - googleusercontent URLs DON'T support HTTP Range — DirectStream + AcerMovies
//     extractors route them through /range-proxy for Range translation
//     (so Stremio can seek).
//   - Cloudflare worker URLs (*.workers.dev) DO support Range natively —
//     play directly via /proxy with hubcloud.cx Referer.
//
// METADATA ENRICHMENT:
//   - height: 480/720/1080/2160
//   - codec: HEVC (x265) for 4K, x264 for lower quality — detected from filename
//   - sourceType: BluRay / WEB-DL — detected from filename
//   - HDR: HDR10 / DolbyVision — detected from filename
//   - audioLabel: Dual-Audio (Hindi+English) / Multi-Audio / Hindi / English /
//     Japanese (for anime) — detected from filename
//   - fileSize: bytes parsed from filename
//
// ANIME SUPPORT:
//   - Detects anime via TMDB genres (Animation=16, original_language=ja)
//   - Anime files typically have Japanese audio + multi-audio (Hindi/English dub)
//   - Detects "Dual Audio" / "Multi Audio" / "Sub" / "Dub" in filenames
//
// CRITICAL FIX vs upload/moviesdrive.js:
//   - Uses got-scraping instead of native https (CF bypass for hubcloud.cx)
//   - Follows pixel.hubcloud.cx redirect chain to final googleusercontent URL
//     (the upload returned stale pixeldrain URLs that 404'd)
//   - Skips verifyPlayable() — would fail on googleusercontent URLs because
//     they need /range-proxy for Range support
//   - Adds subtitles from the universal subtitle engine
//     (src/utils/subtitleProviders.js) + in-file subtitle detection (ESub
//     markers in filenames)

'use strict';

// Task 338 (security audit run-11, findings ⑤⑥): guardedProbe policy for the
// manual redirect walk + ANCHORED family-origin adoption (see each site).
// Task 343 (run-13 fix wave, REPORT.md priority 1): the full guarded-probe
// wiring reaches the rest of the file — assertPublicProbeEntry (entry policy),
// guardedProbeFetch (rangeOk), and the bounded-read body cap (finding ⑥) ride
// in with the same require.
const { assertPublicProbeHop, assertPublicProbeUrl, assertPublicProbeEntry, guardedProbeFetch, boundedProbeText } = require('../utils/guardedProbe.cjs');
// Task 462 (production hotfix, same session): the plain rung rides a
// DEDICATED undici Agent (guarded DNS lookup — egress-guard's own
// guardedDispatcher), NOT the shared global agent. MEASURED on live Render:
// the global agent's long-lived pool tarpits the same hosts the guarded
// Agent answers instantly (deepseek 11.3s vs 366ms; the post-deploy rounds
// saw the bridge chains settle null through the global-pool rung while
// /debug/rawfetch — the guarded class — held 0.9-1.6s x5 concurrent).
const { guardedDispatcher } = require('../utils/egress-guard.cjs');
let _plainDispatchPromise = null;
async function plainFetchDispatcher() {
  if (!_plainDispatchPromise) _plainDispatchPromise = guardedDispatcher();
  return _plainDispatchPromise;
}
const { boundedFetchJson } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 343 (run-13 finding ⑥): boundedGotBuffer — got-scraping stream with a
// counting destroyer at the FETCHER_BODY_CAP parity (12MB); the non-Fetcher
// rung families keep their browser-TLS class while their bodies stop being
// bounded only by upstream goodwill.
const { boundedGotBuffer } = require('../utils/bounded-read.cjs');
// Task 343 (hardening rider): the TMDB key rides the central rotation registry
// (site-secrets.cjs — env TMDB_API_KEY_2 overrides) instead of a module-local
// literal. Same value as the old inline constant.
const { TMDB_SECONDARY } = require('../utils/site-secrets.cjs');

const PROVIDER_NAME = 'MoviesDrive';
// Task 24: site rotates subdomains AND base TLDs (new2→new3→new4→new5 on
// .christmas; Task 208b 2026-10-07: the .christmas family 302s to
// new1.moviesdrive.beer root DROPPING the path+query; Task 521 2026-11-11:
// the WHOLE family (.beer, .christmas, new1/new2.cyou) now 302s to
// new2.moviesdrive.cyou — INTERMEDIATE members drop the path on redirect,
// so a wp-json search aimed at new1.cyou lands on the new2 ROOT HTML →
// "No confident match". MEASURED (sandbox): wp-json search on
// new2.moviesdrive.cyou returns REAL query-dependent JSON ("inception" → 3
// hits incl. the 4K row; nonsense → []), while new1.moviesdrive.beer
// answers the same route with the root <html> page (dead search — the
// Task-520 no-wrong-title refusal was correct). new2.moviesdrive.cyou is
// the live home: wp-json search contract UNCHANGED (Inception verified 3
// JSON hits), post pages → mdrive/archive/<id>/ quality pages → hubcloud
// (the existing mdrive + hubcloud TLD-agnostic machinery downstream).
// getMainUrl() adopts the family redirect target so the NEXT rotation
// self-heals (Task 148 resolveMirrorOrigin pattern, 10min cache).
const MAIN_URL = 'https://new2.moviesdrive.cyou';
const MAIN_URL_FALLBACK = 'https://new1.moviesdrive.cyou';
// Task 338 (run-11 ⑥): the old FAMILY_ORIGIN_RE was UNANCHORED at the tail —
// /^https?:\/\/[a-z0-9.-]*moviesdrive\.[a-z]+/i matched
// `https://x.moviesdrive.evil.com/…` as `https://x.moviesdrive.evil`, so a
// poisoned redirect could adopt a 10-min module-global base on an
// attacker-shaped origin (the "adopted base ≠ answering origin" class).
// Replacement: URL-parse the Location, require https (no plaintext-base
// downgrade) and require the HOSTNAME to END exactly at the family TLD —
// no suffix ride-along, nothing after the TLD letters. The adopted value is
// always a clean origin (no path/query).
function familyOriginFromLocation(loc) {
  try {
    const u = new URL(String(loc));
    if (u.protocol !== 'https:') return null;
    if (u.port) return null; // non-default port = not the family origin shape
    if (!/^(?:[a-z0-9-]+\.)*moviesdrive\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}
// Task 343 (run-13 fix-queue rider): HOST-ANCHORED URL class gates. The old
// `url.includes('googleusercontent.com')` / `.includes('workers.dev')` checks
// answered a query-substring ride-along (https://evil.com/?to=workers.dev) as
// the class — mislabeling the card and misrouting the ship ladder. These parse
// the URL and test the HOSTNAME end-anchored; unparseable → false (never a
// class match).
function isGoogleusercontentUrl(u) {
  try { return /(?:^|\.)googleusercontent\.com$/i.test(new URL(String(u)).hostname); } catch { return false; }
}
function isWorkersDevUrl(u) {
  try { return /(?:^|\.)workers\.dev$/i.test(new URL(String(u)).hostname); } catch { return false; }
}
function isPixeldrainUrl(u) {
  try { return /(?:^|\.)pixeldrain\.(?:com|dev)$/i.test(new URL(String(u)).hostname); } catch { return false; }
}

let __mainBase = null;
let __mainBaseAt = 0;
async function getMainUrl() {
  if (__mainBase && Date.now() - __mainBaseAt < 10 * 60 * 1000) return __mainBase;
  for (const cand of [MAIN_URL, MAIN_URL_FALLBACK]) {
    try {
      const gotScraping = await getGotScraping();
      if (!gotScraping) break;
      const res = await gotScraping.get(`${cand}/`, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        timeout: { request: 10000 },
        throwHttpErrors: false,
        followRedirect: false,
        http2: false,
      });
      const loc = String(res.headers['location'] || '');
      if (res.statusCode >= 200 && res.statusCode < 300) {
        __mainBase = cand; __mainBaseAt = Date.now(); return __mainBase;
      }
      // Family redirect (301/302/307/308): adopt the target origin — the
      // redirector drops path+query (Task 147 class) so search must rebuild
      // on the new home instead of following. Task 338 (run-11 ⑥): only
      // ANCHORED https family origins are adoptable; anything else falls
      // through to the next candidate (never adopted, never cached).
      if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
        const fam = familyOriginFromLocation(loc);
        if (fam) {
          __mainBase = fam; __mainBaseAt = Date.now();
          console.log(`[MoviesDrive] family redirect ${cand} → ${__mainBase} (adopted as base)`);
          return __mainBase;
        }
      }
    } catch { /* try next candidate */ }
  }
  return MAIN_URL; // last-known primary; upstream-down class handled upstream
}
const HUBCLOUD_BASE = 'https://hubcloud.ist'; // Task 622 (measured 2026-11-25): hubcloud.cx is DNS-DEAD (ENOTFOUND both egresses) and every download button on the live new4.moviesdrive.cyou posts links hubcloud.ist (×9 search-recover links measured, 0 × hubcloud.cx); .ist 302s /drive/<id> → hubcloud.mov and every rung follows redirects per-hop. Old value shipped ENOTFOUND → EGRESS_PRIVATE refusals on every file resolution.
// Task 343 (hardening rider): registry-backed (see the require note above).
const TMDB_API_KEY = TMDB_SECONDARY;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
           '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Cache the got-scraping module
let _gotScraping = null;
async function getGotScraping() {
  if (_gotScraping) return _gotScraping;
  try {
    const mod = await import('got-scraping');
    _gotScraping = mod.gotScraping;
  } catch (e) {
    console.error('[MoviesDrive] Failed to load got-scraping:', e.message);
  }
  return _gotScraping;
}

// Task 59: Fetcher transport injection (Task 57 hdhub4u_v2 pattern). The
// addon Fetcher is https.request family:4 with a built-in got-scraping
// fallback on 403/CF — plain hops skip got-scraping's browser-TLS CPU cost,
// which on a true-cold 0.1-CPU boot made the 8-hop chain run 27-31s (cut at
// the 35s cap → zero cards).
let _fetcher = null;
function setTransport(fetcher) { _fetcher = fetcher || null; }
const NEUTRAL_CTX = { config: {} };

async function fetchViaFetcher(url, headers, timeoutMs) {
  if (!_fetcher) return null;
  try {
    const t = await _fetcher.text(NEUTRAL_CTX, new URL(url), { timeout: timeoutMs || 15000, headers });
    return { kind: 'text', text: t };
  } catch (e) {
    // Task 321 (security audit run-1, tracker-domains-json-unguarded-fetch-chain):
    // EGRESS_PRIVATE is a POLICY refusal, not a network failure — returning
    // null here sent the refused URL to the UNGUARDED fallback transports.
    // The refusal is terminal: the caller throws instead of falling back.
    // Task 343 (run-13 fix queue, priority 1 first bullet): map
    // EGRESS_PAYLOAD_TOO_LARGE terminal here too — the body-cap refusal is a
    // POLICY verdict, not a network failure; returning null routed the refused
    // URL into the (now guarded) fallback rungs as a fresh dial.
    if (e && (e.code === 'EGRESS_PRIVATE' || e.code === 'EGRESS_PAYLOAD_TOO_LARGE')) {
      return { kind: 'error', status: 403, code: e.code };
    }
    const status = e?.statusCode || e?.status || 0;
    if (status >= 400) return { kind: 'error', status };
    return null; // network-level → caller fallback path
  }
}

// Task 462: the plain-fetch rung. MEASURED 2026-11-05 (production, Moana-2026
// tt27419466): the gamerxyt bridge fetch (hubcloud.php → the page that carries
// workerUrl/r2Url/pixeldrainIds/gpdlUrl) TARPITS on both existing rungs from
// Render's egress — every /debug/source chain hung at "Following gamerxyt
// bridge…" past the 34s capture cut (Fetcher node-https rung pending, got rung
// pending), while the SAME URL through the plain undici class answers 200 in
// 0.9-1.6s FIVE-WAY CONCURRENT (/debug/rawfetch ×5) and 0.76s from the sandbox
// — a transport-class tarpit, not an IP block, and NOT a timeout-width problem
// (widening the hanging rungs only burns more of the 26s play window / 75s
// chain cap before throwing). The working transport therefore JOINS the
// ladder: plain global fetch with the same guarded-probe policy shape the
// pixel chain's plain rung has ridden since Task 87 (entry probe-hop BEFORE
// any socket, per-redirect adoption checks, boundedProbeText 12MB body cap).
// Default position: THIRD rung (rescue-only — rung 1 answers everywhere it
// ever answered, so healthy hops are byte-identical). opts.preferPlain moves
// it FIRST for the bridge hop specifically (resolveFileUrl) — the one hop
// with measured production hang evidence — so its chain completes in seconds
// inside the user's first window instead of settling zombie-in-background.
async function fetchPlainRung(url, headers, timeoutMs) {
  let currentUrl = url;
  for (let hop = 0; hop < 5; hop++) {
    // Task 338/343 policy parity: entry probe-hop before ANY socket on every
    // hop (the pixel chain's plain rung shape); a refusal is TERMINAL for
    // this fetch (throw — callers treat fetchText throws as honest zeros).
    try { await assertPublicProbeHop(currentUrl); }
    catch (e) { throw new Error(`EGRESS_PRIVATE: plain rung refused ${String(currentUrl).slice(0, 80)}`); }
    let res;
    try {
      const dispatcher = await plainFetchDispatcher();
      const fetchImpl = dispatcher ? (await import('undici')).fetch : fetch;
      res = await fetchImpl(currentUrl, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        ...(dispatcher ? { dispatcher } : {}),
      });
    } catch (e) {
      if (e && e.code === 'EGRESS_PAYLOAD_TOO_LARGE') throw new Error(`EGRESS_PAYLOAD_TOO_LARGE for ${String(currentUrl).slice(0, 80)}`);
      throw e; // network-level → caller's honest zero (fetchText contract)
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      let next;
      try {
        const loc = res.headers.get('location');
        next = loc.startsWith('http') ? loc : new URL(loc, currentUrl).toString();
      } catch { throw new Error(`HTTP ${res.status} malformed Location for ${String(currentUrl).slice(0, 80)}`); }
      try { next = assertPublicProbeUrl(next); } catch { throw new Error(`EGRESS_PRIVATE: redirect Location refused ${String(next).slice(0, 80)}`); }
      currentUrl = next;
      continue;
    }
    if (res.status !== 200) throw new Error(`HTTP ${res.status} for ${String(currentUrl).slice(0, 80)}`);
    const text = await boundedProbeText(res, 12 * 1024 * 1024);
    return text;
  }
  throw new Error(`HTTP redirect budget exhausted for ${String(url).slice(0, 80)}`);
}

// ─── HTTP helpers (got-scraping — bypasses Cloudflare) ─────────────────────
async function fetchText(url, opts) {
  opts = opts || {};
  // Task 53b: per-fetch timeout 8s → 15s — ALIGNED TO THE TRUE ORIGINAL REPO
  // (github.com/SaugatXthaa/PhoeniX, whose fetchText uses 15s). Task 33's 8s
  // tightening zeroed slow-but-alive hops under Render contention (a 6-9s hop
  // is common on the 0.1-CPU instance); the chain total stays bounded by the
  // __deadline__ budget below + the resolver's 45s source ceiling, so a dead
  // hop can no longer starve the pool. Env-tunable for ops without a redeploy.
  const timeout = opts.timeout || (parseInt(process.env.MDV2_FETCH_TIMEOUT_MS, 10) || 15000);
  // Task 462: the plain rung rides a slightly tighter default (10s) — it is
  // the measured ~1s class; 10s absorbs slow weather without stacking a
  // 40s+ worst-case ladder against the 75s CHAIN_CAP (10+15+15). Env-tunable.
  const plainTimeout = Math.min(timeout, parseInt(process.env.MDV2_PLAIN_TIMEOUT_MS, 10) || 10000);
  const headers = {
    'User-Agent': UA,
    'Accept': opts.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
  };
  if (opts.referer) headers['Referer'] = opts.referer;
  if (opts.origin) headers['Origin'] = opts.origin;
  // Task 462: preferPlain — the bridge hop (the ONE hop with production hang
  // evidence) dials the measured-working transport FIRST; the older rungs
  // remain as its fallback ladder.
  if (opts.preferPlain) {
    try {
      return await fetchPlainRung(url, headers, plainTimeout);
    } catch (e) {
      console.log(`[MoviesDrive] plain rung failed (${String(e?.message || e).slice(0, 70)}) — falling through to Fetcher/got`);
    }
  }
  // Task 59: Fetcher first (family:4 + built-in got-scraping fallback on 403/CF)
  const fRes = await fetchViaFetcher(url, headers, timeout);
  if (fRes) {
    if (fRes.kind === 'text') return fRes.text;
    if (fRes.kind === 'error') throw new Error(`HTTP ${fRes.status} for ${url.slice(0, 80)}`);
  }
  // Task 343 (run-13 findings ①+⑥): the fallback rung was the UNGUARDED dial
  // — followRedirect:true with no entry policy, reachable on every guarded
  // rung's failure (loopback: dialed a private literal and auto-followed its
  // 302 onto a second private target while the guarded Fetcher rung refused
  // the same URL pre-socket). Parity shape (movieshunt_v2 fetchText fallback,
  // run-10): entry/per-hop policy + MANUAL followRedirect:false walk, and the
  // body rides boundedGotBuffer (finding ⑥) at the FETCHER_BODY_CAP parity —
  // same got-scraping TLS class, buffer bounded by the counting destroyer.
  const gotScraping = await getGotScraping();
  if (!gotScraping) {
    // Task 462: got unavailable → the plain rung is the rescue before the zero
    try { return await fetchPlainRung(url, headers, plainTimeout); } catch { /* honest zero below */ }
    throw new Error('got-scraping unavailable');
  }
  let currentUrl = url;
  for (let hop = 0; hop < 5; hop++) {
    // Refusal is TERMINAL for this fetch: throw (the rung's failure contract —
    // callers already treat fetchText throws as honest zeros).
    try {
      await assertPublicProbeHop(currentUrl);
    } catch (e) {
      throw new Error(`EGRESS_PRIVATE: fallback rung refused ${String(currentUrl).slice(0, 80)}`);
    }
    let res;
    try {
      res = await boundedGotBuffer(currentUrl, {
        headers,
        timeout: { request: timeout },
        throwHttpErrors: false,
        followRedirect: false,
        http2: true,
      });
    } catch (e) {
      if (e && e.code === 'EGRESS_PAYLOAD_TOO_LARGE') {
        throw new Error(`EGRESS_PAYLOAD_TOO_LARGE for ${String(currentUrl).slice(0, 80)}`);
      }
      throw e;
    }
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      // task180 shape: malformed Location degrades honestly (throw → caller's
      // honest zero). The adopted Location is policy-checked AT ADOPTION (the
      // finding-② exhaustion class closes at the same gate).
      let next;
      try {
        next = res.headers.location.startsWith('http')
          ? res.headers.location
          : new URL(res.headers.location, currentUrl).toString();
      } catch {
        throw new Error(`HTTP ${res.statusCode} malformed Location for ${String(currentUrl).slice(0, 80)}`);
      }
      try { next = assertPublicProbeUrl(next); } catch {
        throw new Error(`EGRESS_PRIVATE: redirect Location refused ${String(next).slice(0, 80)}`);
      }
      currentUrl = next;
      continue;
    }
    if (res.statusCode !== 200) {
      throw new Error(`HTTP ${res.statusCode} for ${String(currentUrl).slice(0, 80)}`);
    }
    return res.body.toString('utf8');
  }
  // Task 462: got-class exhausted (redirect budget / per-hop failures) — the
  // plain rung rescues before the honest zero (same policy shape, same cap).
  try { return await fetchPlainRung(url, headers, plainTimeout); } catch { /* fall through */ }
  throw new Error(`HTTP redirect budget exhausted for ${String(url).slice(0, 80)}`);
}

async function fetchJson(url, opts) {
  const text = await fetchText(url, { ...opts, accept: 'application/json, text/javascript, */*; q=0.01' });
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`JSON parse error: ${e.message}`);
  }
}

// Follow redirects WITHOUT auto-following — we need the Location headers
// to find the final googleusercontent.com URL.
// Chain: pixel.hubcloud.cx → 302 → pixel.<name>.workers.dev → 302 →
//        gamerxyt.com/dl.php?link=<googleusercontent_url>
// The gamerxyt.com/dl.php page returns 200 with HTML, but the actual
// playable video URL is in the ?link= query parameter.
async function fetchRedirectChain(url, maxHops) {
  maxHops = maxHops || 5;
  const gotScraping = await getGotScraping();
  if (!gotScraping) return null;
  let currentUrl = url;
  const referer = HUBCLOUD_BASE + '/';
  for (let i = 0; i < maxHops; i++) {
    // Task 338 (run-11 ⑤): per-hop policy BEFORE any transport dials — the
    // walk is manual, so every hop is known (name + resolve-and-refuse DNS;
    // the movieshunt_v2 run-10 parity shape). A refused hop is TERMINAL for
    // the whole chain: null = honest zero, never an unguarded fallback.
    try {
      await assertPublicProbeHop(currentUrl);
    } catch {
      return null;
    }
    let res;
    // Task 87: hop transport ladder — Fetcher (plain node https) FIRST.
    // Measured 2026-10-01: from Render's IP the 4K chain stalled 70s+ on the
    // pixel.hubcloud hop while got-scraping's browser TLS fingerprint gets
    // tarpitted (the Task 153 totallyacdn class; plain node TLS passes 6/6 on
    // the same URLs). maxRedirects:0 keeps MANUAL hop control (302 Location is
    // what the dl.php?link= extraction depends on). got-scraping (CF-class
    // hops) and plain global fetch remain as fallbacks.
    try {
      if (_fetcher) {
        const fr = await _fetcher.fetchWithTimeout(NEUTRAL_CTX, new URL(currentUrl), {
          timeout: 10000,
          headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Referer': referer },
          maxRedirects: 0,
        });
        res = { statusCode: fr.status, headers: fr.headers || {}, body: String(fr.data || '') };
        if (res.statusCode >= 400) res = null; // real HTTP answer, but let the CF-capable fallback try the hop
      }
    } catch (e) {
      // Task 338 (run-11 ⑤): EGRESS_PRIVATE / EGRESS_PAYLOAD_TOO_LARGE are
      // POLICY refusals, not network failures — the Task-321 terminality
      // contract. The old bare `catch { res = null; }` DEFEATED it: the
      // refused URL fell through to the unguarded got/plain rungs with the
      // real Fetcher injected (production wiring). Refusal → null, terminal.
      if (e && (e.code === 'EGRESS_PRIVATE' || e.code === 'EGRESS_PAYLOAD_TOO_LARGE')) return null;
      res = null; // fall through to got-scraping
    }
    if (!res) {
      try {
        res = await gotScraping(currentUrl, {
          headers: {
            'User-Agent': UA,
            'Accept': 'text/html,*/*',
            'Referer': referer,
          },
          // Task 53b: 6s → 10s per hop — ALIGNED TO THE TRUE ORIGINAL REPO
          // (SaugatXthaa/PhoeniX uses 10s for this same hop). 6s zeroed
          // slow-but-alive hops under Render contention; the fully-stalled
          // chain stays bounded by the __deadline__ budget.
          timeout: { request: 10000 },
          throwHttpErrors: false,
          followRedirect: false,
          http2: true,
        });
      } catch (e) {
        // Task 87: got-scraping timed out / connection failed on this hop —
        // one plain-fetch retry of the same hop; null only if both fail.
        try {
          const alt = await fetch(currentUrl, {
            headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Referer': referer },
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
          });
          // Task 343 (run-13 finding ⑥): the plain-retry body read was an
          // uncapped res.text() — bounded at the FETCHER_BODY_CAP parity;
          // truncation only weakens the regex extraction (honest degrade).
          const altText = await boundedProbeText(alt, 12 * 1024 * 1024);
          res = { statusCode: alt.status, headers: { location: alt.headers.get('location') }, body: altText };
        } catch {
          return null;
        }
      }
    }
    // If redirect, follow
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      // task180: malformed Location degrades honestly (null → honest zero).
      let next;
      try {
        next = res.headers.location.startsWith('http')
          ? res.headers.location
          : new URL(res.headers.location, currentUrl).toString();
      } catch {
        return null;
      }
      // Task 343 (run-13 finding ②): the adopted Location is policy-checked AT
      // ADOPTION. The old loop only checked the next hop PRE-DIAL at the top
      // of the loop — the BUDGET-EXHAUSTED return handed the final unchecked
      // Location back verbatim (loopback: a 6-hop chain's private final URL
      // returned by the exported walk). A refused adoption is TERMINAL (null
      // = honest zero), the same contract as a refused hop.
      try { next = assertPublicProbeUrl(next); } catch { return null; }
      currentUrl = next;
      continue;
    }
    // If 200 — could be the final URL OR a gamerxyt.com/dl.php wrapper page
    if (res.statusCode === 200) {
      const parsed = (() => { try { return new URL(currentUrl); } catch { return null; } })();
      // gamerxyt.com/dl.php?link=<actual_video_url> — extract the link param.
      // Task 338 (run-11 ⑤): adopted URLs are policy-checked before they are
      // returned (the link param is UPSTREAM-CONTROLLED — a private target
      // must not ship as the resolved URL).
      if (parsed && parsed.hostname.includes('gamerxyt') && parsed.pathname.includes('dl.php')) {
        const link = parsed.searchParams.get('link');
        if (link && link.startsWith('http')) {
          try { return assertPublicProbeUrl(link); } catch { return null; }
        }
      }
      // Check body for embedded googleusercontent URL
      if (res.body) {
        const googleMatch = res.body.match(/https:\/\/video-downloads\.googleusercontent\.com\/[A-Za-z0-9_-]+/i);
        if (googleMatch) { try { return assertPublicProbeUrl(googleMatch[0]); } catch { return null; } }
        const lh3Match = res.body.match(/https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9_/-]+/i);
        if (lh3Match) { try { return assertPublicProbeUrl(lh3Match[0]); } catch { return null; } }
      }
    }
    // Non-redirect, non-200, or no URL found — return current URL
    return currentUrl;
  }
  return currentUrl;
}

// ─── TMDB info ─────────────────────────────────────────────────────────────
// Task 33: 10-min TTL cache for TMDB details (see getTMDBInfo below).
const _tmdbInfoCache = new Map();
const TMDB_INFO_TTL_MS = 10 * 60 * 1000;
async function getTMDBInfo(tmdbId, type) {
  const isTV = type === 'tv' || type === 'series';
  // Task 33: 10-min TTL cache — the wrapper retries on empty sweeps and
  // each retry re-called TMDB; on Render every round-trip costs seconds of
  // the source time budget. TMDB details are immutable for our purposes.
  const cacheKey = `${isTV ? 'tv' : 'movie'}:${tmdbId}`;
  const cachedHit = _tmdbInfoCache.get(cacheKey);
  if (cachedHit && Date.now() - cachedHit.at < TMDB_INFO_TTL_MS) return cachedHit.info;
  const url = `https://api.themoviedb.org/3/${isTV ? 'tv' : 'movie'}/${tmdbId}` +
              `?api_key=${TMDB_API_KEY}&append_to_response=external_ids`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA },
      // Task 53b: 8s → 10s — same value as the true original repo.
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await boundedFetchJson(res)
    const info = {
      title: (isTV ? j.name : j.title) || 'Unknown',
      year: ((isTV ? j.first_air_date : j.release_date) || '').slice(0, 4),
      imdbId: j.imdb_id || (j.external_ids && j.external_ids.imdb_id) || null,
      genres: (j.genres || []).map(g => g.id),
      originalLanguage: j.original_language || '',
      type, tmdbId: String(tmdbId),
    };
    // Task 189: cap — this Map bypassed the mdv2CacheSet sweep+cap discipline
    // its siblings (_discoveryCache/_poolCache) use; TMDB ids accumulate
    // without bound on long-lived instances.
    if (_tmdbInfoCache.size >= 64) _tmdbInfoCache.delete(_tmdbInfoCache.keys().next().value);
    _tmdbInfoCache.set(cacheKey, { at: Date.now(), info });
    return info;
  } catch (e) {
    console.log(`[MoviesDrive] TMDB lookup failed: ${e.message}`);
    return null;
  }
}

// ─── Search MoviesDrive ───────────────────────────────────────────────────
// Task 24: the Typesense-backed /search.php is BROKEN upstream — every query
// (title, partial, even imdb id) returns the same 15 latest posts regardless
// of q. Live-verified the WordPress search controller works and ranks exact
// titles first: /wp-json/wp/v2/search?search=<q> → [{title, url}].
// No imdb_id field exists in either wp-json endpoint, so best-match is
// title-scored (see scoreCandidate below).
function decodeWpEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&#8211;|&ndash;/g, '–')
    .replace(/&mdash;/g, '—').replace(/&#8217;|&rsquo;/g, "'")
    .replace(/<[^>]+>/g, '').trim();
}

// Task 343 (run-13 finding ⑤): the wp-json permalink is UPSTREAM-CONTROLLED
// (the search response's url field) and is DIALED verbatim by
// getDownloadLinks — adopt only END-ANCHORED https family origins (the
// familyOriginFromLocation hostname shape). Relative permalinks ride the
// adopted MAIN_URL base (already family-pinned by Task 338) and pass.
function isFamilyPermalink(p) {
  const s = String(p || '');
  if (!s.startsWith('http')) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.port && /^(?:[a-z0-9-]+\.)*moviesdrive\.[a-z]{2,}$/i.test(u.hostname);
  } catch { return false; }
}

async function searchMoviesdrive(query, perPage) {
  perPage = perPage || 10;
  const base = await getMainUrl();
  const url = `${base}/wp-json/wp/v2/search?search=${encodeURIComponent(query)}&per_page=${perPage}`;
  try {
    const data = await fetchJson(url, { referer: base + '/' });
    if (!Array.isArray(data)) return [];
    return data.map(h => ({
      id: h.id,
      imdbId: null,               // wp-json search controller has no imdb field
      title: decodeWpEntities(h.title),
      permalink: h.url || '',
      thumbnail: '',
      categories: [],
      date: '',
    })).filter(r => r.title && r.permalink && isFamilyPermalink(r.permalink));
  } catch (e) {
    console.log(`[MoviesDrive] Search failed: ${e.message}`);
    return [];
  }
}

// ─── Title scoring for best-post match (Task 24) ─────────────────────────
// The old logic (imdb match → contains → blind searchResults[0]) shipped
// WRONG-post streams whenever the site index had a gap: the blind fallback
// picked unrelated latest posts (F1 → Bigg Boss) and the wrapper's TMDB-titled
// card hid the mismatch. New approach: score every candidate, accept only a
// genuine title relation, otherwise return no post (zero wrong streams).
function normalizeTitleForMatch(s) {
  return String(s || '').toLowerCase()
    // Task 24: fold diacritics FIRST (NFD + strip combining marks) — TMDB
    // "Shippūden" (U+016B) vs site "Shippuden" (ASCII) must tokenize alike,
    // otherwise the [^a-z0-9] strip below splits ū into a gap and kills the
    // match (same class of bug as the Task 20 apostrophe normalization).
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/^download\s+/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')  // strip [] () {} groups
    .replace(/\b(480p|720p|1080p|2160p|4k|web-?dl|web-?rip|bluray|bdrip|brrip|hdtv|hdrip|hevc|x264|x265|h265|10bit|dual[\s-]?audio|multi[\s-]?audio|esub?s?|hindi|english|dubbed|org|original|audio|season|complete|added|imax|uhd|hdr10\+?|dv)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function scoreCandidate(requestedTitle, requestedYear, postTitle, isTV) {
  const tNorm = normalizeTitleForMatch(requestedTitle);
  const pNorm = normalizeTitleForMatch(postTitle);
  if (!tNorm || !pNorm) return 0;
  const tTok = new Set(tNorm.split(' '));
  const pTok = pNorm.split(' ');
  if (pTok.length === 0) return 0;
  // containment both ways + token overlap ratio
  const overlap = pTok.filter(w => tTok.has(w)).length;
  const ratio = overlap / Math.max(1, tTok.size);
  const contained = pNorm.includes(tNorm) || tNorm.includes(pNorm);
  let score = contained ? 0.6 + 0.4 * ratio : ratio;
  // year sanity: post mentioning the requested year (±1) is a strong signal;
  // a DIFFERENT modern year suggests a different title entirely
  const years = (postTitle.match(/(19|20)\d{2}/g) || []).map(Number);
  if (requestedYear && years.length) {
    if (years.some(y => Math.abs(y - requestedYear) <= 1)) score += 0.25;
    else score -= 0.3;
  }
  // format awareness (Task 24): "Naruto Shippuden" the SERIES post and the
  // "Naruto Shippuden: The Lost Tower" MOVIE post tokenize identically and
  // can tie after the year penalty — break the tie with season/episode
  // markers on the RAW post title.
  const seriesLike = /\b(seasons?\s*\d|s\d{1,2}\s*[–—-]|episode\s*\d|\bep\d+\b|complete\s+(anime\s+)?(web\s+)?series)\b/i.test(String(postTitle || ''));
  if (isTV) score += seriesLike ? 0.2 : -0.15;
  else if (seriesLike) score -= 0.1;
  return Math.max(0, Math.min(1.25, score));
}

function pickBestPost(searchResults, info, isTV) {
  const requestedYear = info.year ? parseInt(info.year, 10) : null;
  let best = null, bestScore = 0;
  for (const r of searchResults) {
    const s = scoreCandidate(info.title, requestedYear, r.title, isTV);
    if (s > bestScore) { best = r; bestScore = s; }
  }
  // threshold: containment alone (0.6) passes when year confirms; token
  // overlap without containment needs enough matching words
  if (best && bestScore >= 0.6) return best;
  return null;   // refuse: better zero streams than a wrong-title file
}

// ─── Quality detection ────────────────────────────────────────────────────
function detectQuality(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('2160') || t.includes('4k') || t.includes('uhd')) return '2160p';
  if (t.includes('1080')) return '1080p';
  if (t.includes('720'))  return '720p';
  if (t.includes('480'))  return '480p';
  return '1080p';
}

// ─── Detect audio language (incl. anime Japanese/dual-audio) ──────────────
function detectLanguage(text, isAnime) {
  const t = (text || '').toLowerCase();
  // Anime typically has Japanese + English/Hindi dual-audio
  if (isAnime) {
    if (t.includes('dual') || (t.includes('japanese') && (t.includes('english') || t.includes('hindi')))) return 'Dual-Audio';
    if (t.includes('multi')) return 'Multi-Audio';
    if (t.includes('english') || t.includes('dub')) return 'English (Dub)';
    if (t.includes('japanese') || t.includes('sub')) return 'Japanese (Sub)';
    return 'Japanese';
  }
  if (t.includes('multi')) return 'Multi-Audio';
  if (t.includes('dual'))  return 'Dual-Audio';
  if (t.includes('hindi') && (t.includes('english') || t.includes('eng'))) return 'Dual-Audio';
  if (t.includes('hindi')) return 'Hindi';
  if (t.includes('english') || t.includes('eng')) return 'English';
  if (t.includes('tamil') || t.includes('tam')) return 'Tamil';
  if (t.includes('telugu') || t.includes('tel')) return 'Telugu';
  return 'Multi-Audio';
}

// ─── Detect codec from filename ───────────────────────────────────────────
function detectCodec(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('x265') || t.includes('h265') || t.includes('hevc')) return 'HEVC';
  if (t.includes('x264') || t.includes('h264') || t.includes('avc')) return 'x264';
  if (t.includes('av1')) return 'AV1';
  // 4K typically uses HEVC
  if (t.includes('2160') || t.includes('4k')) return 'HEVC';
  return 'x264';
}

// ─── Detect source type from filename ─────────────────────────────────────
function detectSourceType(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('remux')) return 'BluRay Remux';
  if (t.includes('bluray') || t.includes('bdrip') || t.includes('brrip')) return 'BluRay';
  if (t.includes('web-dl') || t.includes('webdl')) return 'WebDL';
  if (t.includes('webrip')) return 'WebRip';
  if (t.includes('hdtv')) return 'HDTV';
  return 'WebDL';
}

// ─── Detect HDR from filename ─────────────────────────────────────────────
function detectHdr(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('dolby vision') || t.includes(' dv ') || t.includes('dovi')) return 'DolbyVision';
  if (t.includes('hdr10+')) return 'HDR10+';
  if (t.includes('hdr10')) return 'HDR10';
  if (t.includes('hdr')) return 'HDR';
  return '';
}

// ─── Detect file size from filename ───────────────────────────────────────
function detectSize(text) {
  if (!text) return null;
  const m = text.match(/([\d.]+)\s*(GB|MB)/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  return {
    raw: m[0],
    bytes: unit === 'GB' ? val * 1024 * 1024 * 1024 : val * 1024 * 1024,
  };
}

// ─── Get the hubcloud search query for a specific quality ──────────────────
function buildSearchQuery(title, qualityLabel) {
  let clean = title
    .replace(/^Download\s+/i, '')
    .replace(/\s*\(?\d{4}\)?\s*/g, ' ')
    .replace(/\s*\[.*?\]\s*/g, ' ')
    .replace(/\s*\{.*?\}\s*/g, ' ')
    .replace(/\s*(?:WEB-DL|BluRay|AMZN|WEBRip|HDRip|Dual Audio|Hindi Dubbed|English)\s.*/i, '')
    .replace(/\s+\d+(?:\.\d+)?\s*(?:GB|MB)\b.*/i, '')
    .trim();
  const qNum = qualityLabel.match(/\d+/)?.[0] || '';
  if (qNum) clean += ` ${qNum}p`;
  return clean;
}

// ─── Fetch movie page and extract download links ──────────────────────────
async function getDownloadLinks(permalink, season, episode) {
  const url = permalink.startsWith('http') ? permalink : (MAIN_URL + permalink);
  const html = await fetchText(url, { referer: MAIN_URL + '/' });

  const decoded = html.replace(/&amp;/g, '&').replace(/&lt;/g, '<')
                      .replace(/&gt;/g, '>').replace(/&quot;/g, '"')
                      .replace(/&#039;/g, "'").replace(/&#x27;/g, "'")
                      .replace(/&nbsp;/g, ' ').replace(/&#8211;/g, '-')
                      .replace(/&ndash;/g, '-').replace(/&mdash;/g, '-');

  const links = [];

  // Pattern 1: hubcloud search-recover links (movie format)
  // The button text is just "DOWNLOAD NOW" (no quality marker) — the quality
  // lives in the header (<h4>/<h5>) IMMEDIATELY BEFORE each button, e.g.
  //   <h5>...{Hindi-English} <span>480p [500MB]</span></h5><h5><a href=search-recover...>
  // Extract the nearest preceding quality token per link so every quality
  // keeps its own label. Previously all links fell back to detectQuality()
  // returning '1080p' and the seenQualities dedupe collapsed the page to a
  // single resolved quality (often dropping the 4K file entirely).
  const re = /<a[^>]+href="(https:\/\/hubcloud\.[a-z]+\/drive\/search-recover\.php\?from_ac=[A-Za-z0-9_-]+(?:&q=[A-Za-z0-9+/=_-]+)?)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(decoded)) !== null) {
    const url = m[1];
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (!text) continue;
    const before = decoded.slice(Math.max(0, m.index - 550), m.index);
    const qAll = [...before.matchAll(/(2160p|1080p|720p|480p|360p|4K)/gi)];
    let quality;
    if (qAll.length > 0) {
      const tok = qAll[qAll.length - 1][1].toLowerCase();
      quality = tok === '4k' ? '2160p' : tok;
    }
    links.push({ url, text, quality, type: 'movie' });
  }

  // Pattern 2: mdrive.lol archive links (movie AND TV format)
  // Movies also use mdrive.lol for some titles (e.g. Your Name)
  // Each mdrive.lol URL is a quality-specific archive page containing episode links
  const mdriveRe = /<a[^>]+href="(https:\/\/mdrive\.lol\/archive\/\d+\/?)"[^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let mm;
  while ((mm = mdriveRe.exec(decoded)) !== null) {
    const text = mm[2].replace(/<[^>]+>/g, '').trim();
    // Parse quality from text (e.g. "1080p_10BIT_HEVC [1.72 GB]" or "480p [445.57 MB]")
    const qMatch = text.match(/(\d{3,4})p/);
    const quality = qMatch ? `${qMatch[1]}p` : (text.includes('4k') ? '2160p' : '720p');
    // Detect codec from text (e.g. "1080p_10BIT_HEVC" → HEVC)
    const isHevc = /hevc|x265|h265|10bit/i.test(text);
    const isX264 = /x264|h264/i.test(text);
    links.push({
      url: mm[1],
      text,
      quality,
      type: 'mdrive',  // mdrive.lol archive (used for both movies and TV)
      codec: isHevc ? 'HEVC' : (isX264 ? 'x264' : null),
      // For TV: season is set below; for movies: season stays undefined
      season: season ? parseInt(season) : undefined,
    });
  }

  // For TV shows: assign mdrive.lol URLs to seasons using season markers
  if (season) {
    // Walk through HTML and track season markers
    const markers = [];
    const seasonRe = /(?:Season\s+(\d+)|S(\d{2})|SEASON\s+(\d+)|\[Season\s+(\d+)\])/gi;
    let sm;
    while ((sm = seasonRe.exec(decoded)) !== null) {
      const seasonNum = sm[1] || sm[2] || sm[3] || sm[4];
      if (seasonNum) {
        const num = parseInt(seasonNum);
        if (num >= 1 && num <= 50) {
          markers.push({ pos: sm.index, season: num });
        }
      }
    }
    // Mark mdrive.lol positions (already in links array, but we need positions)
    const mdrivePositions = [];
    const mdriveRe2 = /href="(https:\/\/mdrive\.lol\/archive\/\d+\/?)"[^>]*>([\s\S]{0,100}?)<\/a>/gi;
    let mm2;
    while ((mm2 = mdriveRe2.exec(decoded)) !== null) {
      const text = mm2[2].replace(/<[^>]+>/g, '').trim();
      // Only "Single Episode" links (skip "Zip" archives) for TV
      if (text.toLowerCase().includes('single episode')) {
        mdrivePositions.push({ pos: mm2.index, url: mm2[1], text });
      }
    }
    markers.sort((a, b) => a.pos - b.pos);
    mdrivePositions.sort((a, b) => a.pos - b.pos);

    // Assign each mdrive.lol URL to its most recent season
    let currentSeason = null;
    const allMarkers = [...markers, ...mdrivePositions.map(p => ({ pos: p.pos, ...p }))].sort((a, b) => a.pos - b.pos);
    for (const marker of allMarkers) {
      if (marker.season !== undefined && !marker.url) {
        currentSeason = marker.season;
      } else if (marker.url && currentSeason === parseInt(season)) {
        // Update the corresponding link in the links array
        const link = links.find(l => l.url === marker.url && l.type === 'mdrive');
        if (link) {
          link.type = 'tv';
          link.season = currentSeason;
        }
      }
    }
    // Remove mdrive.lol links that didn't match the requested season
    for (let i = links.length - 1; i >= 0; i--) {
      if (links[i].type === 'mdrive' && links[i].season === undefined) {
        // For TV: keep only links that matched the season
        // (mdrive.lol links without season assignment are removed for TV)
        // BUT for movies: mdrive.lol links have type='mdrive' and should be kept
        // Only remove if this is a TV request (season != null)
        links.splice(i, 1);
      }
    }
  }

  return links;
}

// ─── Resolve TV episode from mdrive.lol archive page ──────────────────────
async function resolveTvEpisode(mdriveUrl, season, episode, quality) {
  // Task 462: preferPlain — MEASURED from live production egress (rawfetch,
  // guarded class): mdrive.lol/archive answers 200 in 623ms while the chain's
  // Fetcher/got rungs burn 30s+ per hop under the 0.1-CPU contention class
  // (the same session's production rounds: File IDs logged at ~20-24s). The
  // guarded rung dials FIRST; Fetcher/got remain the fallback ladder.
  const html = await fetchText(mdriveUrl, { referer: MAIN_URL + '/', preferPlain: true });

  const decoded = html.replace(/&amp;/g, '&').replace(/&lt;/g, '<')
                      .replace(/&gt;/g, '>').replace('&quot;', '"')
                      .replace(/&nbsp;/g, ' ').replace(/&ndash;/g, '-')
                      .replace(/&#8211;/g, '-');

  const markers = [];
  // Episode markers — multiple formats
  const epRe = /<span[^>]*color:\s*#ff0000[^>]*>(Ep\d+|Episode\s*\d+|E\d+)<\/span>/gi;
  let em;
  while ((em = epRe.exec(decoded)) !== null) {
    const epText = em[1];
    const epNumMatch = epText.match(/(\d+)/);
    if (epNumMatch) {
      markers.push({ pos: em.index, episode: parseInt(epNumMatch[1]), epText });
    }
  }
  // Also look for episode markers in other formats (not just red spans)
  // e.g. <strong>Ep01</strong> or just "Ep01" in text
  const epRe2 = /(?:>|\s)(Ep\d+|Episode\s*\d+)(?:<|\s)/gi;
  let em2;
  while ((em2 = epRe2.exec(decoded)) !== null) {
    const epText = em2[1];
    const epNumMatch = epText.match(/(\d+)/);
    if (epNumMatch) {
      const epNum = parseInt(epNumMatch[1]);
      // Don't add duplicates
      if (!markers.some(m => m.episode === epNum && Math.abs(m.pos - em2.index) < 100)) {
        markers.push({ pos: em2.index, episode: epNum, epText });
      }
    }
  }

  // hubcloud.cx URL markers — use larger limit (500 chars) to handle <img> inside <a>
  // (mdrive.lol pages use image buttons instead of text links)
  // Task 22: hubcloud TLD rotates (.cx → .ist live-verified 2026-09-14) — match any TLD
  const urlRe = /href="(https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+)"[^>]*>([\s\S]{0,500}?)<\/a>/gi;
  let um;
  while ((um = urlRe.exec(decoded)) !== null) {
    const linkText = um[2].replace(/<[^>]+>/g, '').trim();
    markers.push({ pos: um.index, url: um[1], type: 'url', linkText });
  }
  // Fallback: if no </a> found, just find bare URLs (some pages don't close <a>)
  if (!markers.some(m => m.type === 'url')) {
    const bareRe = /href="(https:\/\/hubcloud\.[a-z]+\/drive\/[A-Za-z0-9_]+)"/gi;
    let bm;
    while ((bm = bareRe.exec(decoded)) !== null) {
      markers.push({ pos: bm.index, url: bm[1], type: 'url', linkText: '' });
    }
  }
  markers.sort((a, b) => a.pos - b.pos);

  let currentEp = null;
  let currentEpText = null;
  for (const marker of markers) {
    if (marker.episode !== undefined) {
      currentEp = marker.episode;
      currentEpText = marker.epText;
    } else if (marker.type === 'url' && currentEp === parseInt(episode)) {
      const fileId = marker.url.match(/\/drive\/([A-Za-z0-9_]+)/)?.[1];
      if (fileId) {
        // Build a descriptive filename from the link text + episode info
        const fileName = marker.linkText || `${currentEpText || 'E' + episode} ${quality}`;
        return { fileId, fileUrl: marker.url, quality, fileName };
      }
    }
  }

  // Fallback: if no episode markers found, use the FIRST file link on the page
  // (for movies on mdrive.lol, there's typically just one file)
  // Task 24 guard: if the page DOES carry episode markers but none matches the
  // requested episode, the archive simply doesn't host that episode (e.g. the
  // Naruto "Season 1-16" post's archives only hold the latest EP349/350).
  // Serving EP349 labeled as S01E01 is exactly the mismatch this task removes
  // — refuse instead of falling back to the first file.
  const allEpNums = new Set();
  const looseEpRe = /(?:ep|episode)\s*(\d{1,4})/gi;
  let lm;
  while ((lm = looseEpRe.exec(decoded)) !== null) allEpNums.add(parseInt(lm[1], 10));
  if (allEpNums.size > 0 && !allEpNums.has(parseInt(episode, 10))) {
    console.log(`[MoviesDrive]   ✗ Archive hosts episodes [${[...allEpNums].slice(0, 8).join(', ')}${allEpNums.size > 8 ? ', …' : ''}] — episode ${episode} not present, refusing wrong-episode fallback`);
    return null;
  }
  const firstUrl = markers.find(m => m.type === 'url');
  if (firstUrl) {
    const fileId = firstUrl.url.match(/\/drive\/([A-Za-z0-9_]+)/)?.[1];
    if (fileId) {
      console.log(`[MoviesDrive]   ⚠ No episode marker found, using first file on page`);
      const fileName = firstUrl.linkText || `Movie ${quality}`;
      return { fileId, fileUrl: firstUrl.url, quality, fileName };
    }
  }

  return null;
}

// ─── Get a fresh FROM_AC_TOKEN from the hubcloud page ─────────────────────
// Task 22: the hubcloud TLD rotates (.cx → .ist live-verified 2026-09-14).
// Remember the live base from each fetched link so downstream API calls
// (search-recover, pixel, gpdl) hit the same rotating domain.
// Task 343 (run-13 finding ⑦): the adoption is END-ANCHORED + TTL'd — the
// familyOriginFromLocation parity shape (run-11 ⑥ class, second site). The
// old prefix regex /https:\/\/hubcloud\.[a-z]+/i adopted `hubcloud.evil` out
// of `https://hubcloud.evil.com/…` and latched process-globally with no TTL
// (loopback: later requests' token+title queries dialed the attacker origin).
let __hubcloudBase = HUBCLOUD_BASE;
let __hubcloudBaseAt = 0;
const HUBCLOUD_BASE_TTL_MS = 10 * 60 * 1000;
function hubcloudBaseFromUrl(hubcloudUrl) {
  try {
    const u = new URL(String(hubcloudUrl));
    if (u.protocol !== 'https:') return null;
    if (u.port) return null; // non-default port = not the family origin shape
    if (!/^hubcloud\.[a-z]{2,}$/i.test(u.hostname)) return null; // END-anchored bare family host
    return u.origin.toLowerCase();
  } catch {
    return null;
  }
}
async function getFromAcToken(hubcloudUrl) {
  const adopted = hubcloudBaseFromUrl(hubcloudUrl);
  if (adopted) { __hubcloudBase = adopted; __hubcloudBaseAt = Date.now(); }
  const directUrl = hubcloudUrl;
  const html = await fetchText(directUrl, { referer: MAIN_URL + '/' });
  const tokenMatch = html.match(/FROM_AC_TOKEN\s*=\s*"([^"]+)"/);
  if (!tokenMatch) {
    throw new Error('Could not extract FROM_AC_TOKEN from hubcloud page');
  }
  return tokenMatch[1];
}

// ─── Search hubcloud.cx API for the right file ────────────────────────────
async function searchHubcloud(token, query) {
  // Task 343 (run-13 finding ⑦): the adopted base is TTL'd (10min, the
  // __mainBase parity) — an expired adoption falls back to the constant
  // HUBCLOUD_BASE until the next live fetch re-adopts.
  const base = (__hubcloudBase && Date.now() - __hubcloudBaseAt < HUBCLOUD_BASE_TTL_MS) ? __hubcloudBase : HUBCLOUD_BASE;
  const pageUrl = `${base}/drive/search-recover.php?from_ac=${token}`;
  const qEnc = encodeURIComponent(query);
  const apiUrl = `${base}/drive/search-recover.php?api=search&q=${qEnc}&page=1&from_ac=${token}`;
  try {
    const data = await fetchJson(apiUrl, { referer: pageUrl });
    return data.hits || [];
  } catch (e) {
    console.log(`[MoviesDrive] Hubcloud search failed for "${query}": ${e.message}`);
    return [];
  }
}

// ─── HEAD-liveness check for mirror URLs (pixeldrain DMCA decoys 404) ──────
async function headOk(url) {
  // Task 343 (run-13 finding ③): the probe rungs auto-followed 302s with no
  // entry/per-hop policy (loopback: hostile fronts landed sockets on private
  // literal targets). Parity: entry policy + MANUAL followRedirect:false walk
  // with per-hop assertPublicProbeHop; an adopted Location is policy-checked
  // at adoption; a refused hop / malformed / refused Location / exhausted
  // budget is a DEAD probe (fail-closed false — the card just doesn't ship).
  try {
    const gotScraping = await getGotScraping();
    if (!gotScraping) return false;
    let currentUrl = url;
    for (let hop = 0; hop < 5; hop++) {
      try { await assertPublicProbeHop(currentUrl); } catch { return false; }
      let res;
      try {
        res = await gotScraping(currentUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': UA },
          timeout: { request: 6000 },
          throwHttpErrors: false,
          followRedirect: false,
        });
      } catch (e) { return false; } // flap/timeout → dead (old catch shape)
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let next;
        try {
          next = res.headers.location.startsWith('http')
            ? res.headers.location
            : new URL(res.headers.location, currentUrl).toString();
        } catch { return false; }
        try { next = assertPublicProbeUrl(next); } catch { return false; }
        currentUrl = next;
        continue;
      }
      return res.statusCode >= 200 && res.statusCode < 400;
    }
    return false; // redirect budget exhausted → dead (fail-closed)
  } catch (e) { return false; }
}

// Task 184: R2 presigned URLs are GET-only (HEAD → 403 signature mismatch)
// but serve real 206s to GET+Range — probe with a 2-byte range GET and cancel
// the body as soon as the status lands so a 500MB+ file never downloads.
async function rangeOk(url) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    // Task 343 (run-13 finding ③): guardedProbeFetch — entry policy + DNS +
    // guardedDispatcher per-connect validation on EVERY followed hop + final
    // hop assert (the pixeldrain/streamGate parity bar; the run-13 REPORT
    // names this rung for the guardedProbeFetch shape). Refusal → catch →
    // false (fail-closed dead).
    const res = await guardedProbeFetch(url, {
      headers: { 'User-Agent': UA, Range: 'bytes=0-1' },
      signal: ctrl.signal,
      redirect: 'follow',
    });
    const ok = res.status === 206 || res.status === 200;
    try { if (res.body) await res.body.cancel(); } catch (_) { /* already closed */ }
    clearTimeout(timer);
    return ok;
  } catch (e) { return false; }
}

// Task 41: cached pixeldrain liveness. The user wants WORKING pixeldrain
// cards shipped from supporting sources — but every request re-HEADing the
// same IDs would burn the resolve deadline (each probe ≤6s). A file's decoy
// status flips rarely, so cache the probe verdict per ID for 30 minutes:
// the first chain pays one probe after its primary card is already resolved,
// every request inside the TTL ships the extra card with zero added latency.
// Task 42: the verdict is now CONTENT-AWARE via streamGate.pdVideoOk — the
// status-only headOk passed 7GB season-pack ZIPs (sweep-caught on Breaking
// Bad S1E1). pdVideoOk demands video evidence (ct / Content-Disposition);
// network-inconclusive results stay 'unknown' → treated as not-verified
// (the extra mirror card is skipped, the primary card is untouched).
const _pdAliveCache = new Map(); // pdId -> { alive, at }
const PD_ALIVE_TTL_MS = 30 * 60 * 1000;
const { pdVideoOk, probe: pdProbe } = require('../utils/streamGate.cjs');
async function pdAliveCached(pdId) {
  const hit = _pdAliveCache.get(pdId);
  if (hit && Date.now() - hit.at < PD_ALIVE_TTL_MS) return hit.alive;
  // Task 172: verdict-aware caching + the BARE streaming endpoint. (1) Only
  // DEFINITIVE verdicts (alive/dead) are cached — an 'unknown' (Render
  // datacenter-IP 403 gate, network flake) previously poisoned the cache as
  // alive=false for 30min while the user's residential IP would pass the
  // very gate that rejected ours, starving the seekable mirror class.
  // (2) The probe (and every shipped card) uses /api/file/<id> WITHOUT
  // ?download — the bare endpoint is the streaming class (lighter per-IP
  // rate accounting than registered downloads) and carries no
  // Content-Disposition: attachment for the player to trip over. Verified
  // live: bare endpoint answers 206 + Accept-Ranges on multi-GB mkv.
  const verdict = await pdProbe(`https://pixeldrain.dev/api/file/${pdId}`);
  const definitive = verdict === 'alive' || verdict === 'dead';
  if (_pdAliveCache.size > 256) {
    // Task 343 (hardening rider): FIFO delete (the mdv2CacheSet shape) — the
    // old wholesale clear() mass-invalidated live verdicts and caused mass
    // re-probe bursts; FIFO evicts exactly one oldest entry per insert.
    const oldest = _pdAliveCache.keys().next().value;
    if (oldest !== undefined) _pdAliveCache.delete(oldest);
  }
  if (definitive) _pdAliveCache.set(pdId, { alive: verdict === 'alive', at: Date.now() });
  return verdict === 'alive';
}

// Task 34: gpdl.hubcloud.* is a 302 front for a workers.dev backend. Probe
// it with a redirect-following HEAD and return the FINAL URL when the
// backend is alive (a *.workers.dev URL survives the resolver's
// HubCloud-CDN filter and plays via /proxy), or null when the backend is
// dead — the old code accepted the bare gpdl redirect page unconditionally,
// which both shipped dead cards (worker currently answers HTTP 500) and
// starved the HEAD-checked PixelDrain fallback of a chance.
async function probeGpdl(gpdlUrl) {
  // Task 87: the gpdl workers.dev front FLAPS between 200 and 500 windows
  // (measured live: same URL 500 → 200 within minutes; prod sweeps kept
  // landing in 500 windows and the 4K chain honest-zeroed). Retry the probe
  // with a GET+Range fallback — a 500 on HEAD/GET here is a WINDOW, not a
  // definitive answer, so give it 3 shots before declaring dead.
  // Task 343 (run-13 findings ③+④+⑥): the rung was a followRedirect:true dial
  // with no policy that adopted res.url as the final URL (loopback: hostile
  // fronts auto-followed 302s onto private literals and the adopted res.url
  // SHIPPED as the only playable card). Parity: entry policy + MANUAL
  // followRedirect:false walk with per-hop assertPublicProbeHop + adoption-
  // checked Locations; the returned final URL is every-hop-verified (finding
  // ④ closes at the source) and the GET rung reads bounded via
  // boundedGotBuffer (finding ⑥ — the old rung buffered res.rawBody uncapped).
  const gotScraping = await getGotScraping();
  if (!gotScraping) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 800));
    for (const method of ['HEAD', 'GET']) {
      try {
        let currentUrl = gpdlUrl;
        let finalUrl = null;
        for (let hop = 0; hop < 5; hop++) {
          try { await assertPublicProbeHop(currentUrl); } catch { return null; } // refused → dead
          let status = 0;
          let location = null;
          try {
            if (method === 'HEAD') {
              const res = await gotScraping(currentUrl, {
                method,
                headers: { 'User-Agent': UA },
                timeout: { request: 6000 },
                throwHttpErrors: false,
                followRedirect: false,
              });
              status = res.statusCode;
              location = res.headers.location;
            } else {
              const res = await boundedGotBuffer(currentUrl, {
                method,
                headers: { 'User-Agent': UA, Range: 'bytes=0-1023' },
                timeout: { request: 6000 },
                throwHttpErrors: false,
                followRedirect: false,
              });
              status = res.statusCode;
              location = res.headers.location;
            }
          } catch (e) { break; } // flap/timeout → next method (old catch shape)
          if (status >= 300 && status < 400 && location) {
            let next;
            try {
              next = String(location).startsWith('http')
                ? location
                : new URL(location, currentUrl).toString();
            } catch { return null; }
            try { next = assertPublicProbeUrl(next); } catch { return null; }
            currentUrl = next;
            continue;
          }
          if (status >= 200 && status < 400) finalUrl = currentUrl;
          break; // 4xx/5xx on this method → try GET once (flap window class)
        }
        if (finalUrl) {
          const finalHost = new URL(finalUrl).hostname || '';
          // Alive only if the redirect landed on a real file host — not another
          // hubcloud CDN front (which would just be another HTML redirect page;
          // the OLD shape fell through to the next method/retry here — keep
          // that: only a non-front final URL returns alive).
          if (!/^(pixel|gpdl|gpdl2)\.hubcloud\./.test(finalHost)) return finalUrl;
        }
        // 5xx / hubcloud-front landing on this method → try GET once (workers
        // sometimes 500 HEAD only)
      } catch (e) { /* flap/timeout → next attempt */ }
    }
  }
  return null;
}

// Task 34: decode a gamerxyt dl.php redirect bridge into its real
// destination. The bridge URL literally carries the target in link= —
// decoding it lets the card ship the direct googleusercontent URL (same
// /range-proxy routing as the GDrive tier) instead of a raw bridge URL
// that would bypass our proxies.
function decodeGamerxytBridge(u) {
  const link = u.searchParams.get('link') || '';
  if (/^https:\/\/(video-downloads|lh3)\.googleusercontent\.com\//.test(link)) {
    return { url: link, source: 'GDrive' };
  }
  return null; // bridge to somewhere unexpected — don't ship blind
}

// Task 34: gpdl-class URLs come in two shapes:
//   a) https://gamerxyt.com/dl.php?link=<googleusercontent URL> — decode
//      the bridge directly
//   b) https://gpdl.hubcloud.*/?id=... — 302 front for a workers.dev
//      backend; redirect-following HEAD probe, then decode whatever the
//      chain lands on (currently some ids answer HTTP 500 → dead →
//      PixelDrain fallback, others land on a gamerxyt bridge → decode)
// Returns { url, source } or null — null lets the PixelDrain fallback run
// (the old code accepted the bare gpdl URL unconditionally, which both
// shipped dead cards and starved the HEAD-checked PixelDrain fallback).
async function resolveGpdlTarget(gpdlUrl) {
  try {
    const u = new URL(gpdlUrl);
    const isGamerxytBridge = /(^|\.)gamerxyt\.com$/.test(u.hostname) && u.pathname.includes('dl.php');
    if (isGamerxytBridge) return decodeGamerxytBridge(u);
    if (/^(gpdl|gpdl2)\.hubcloud\./.test(u.hostname)) {
      const finalUrl = await probeGpdl(gpdlUrl);
      if (finalUrl) {
        // Task 343 (run-13 finding ④): the adopted redirect target is
        // policy-checked AT THE RETURN — the value that SHIPS as the playable
        // card must be a public http(s) URL; fail-closed null lets the
        // PixelDrain fallback run (the probeGpdl walk already verifies every
        // hop; this is the adoption-time gate on the shipped value).
        try { assertPublicProbeUrl(finalUrl); } catch { return null; }
        const f = new URL(finalUrl);
        if (/(^|\.)gamerxyt\.com$/.test(f.hostname) && f.pathname.includes('dl.php')) {
          return decodeGamerxytBridge(f);
        }
        return { url: finalUrl, source: 'HubCloud-10Gbps' };
      }
    }
    return null;
  } catch (e) { return null; }
}

// ─── Resolve hubcloud.cx/drive/<fileId> → direct download URLs ────────────
function currentHubcloudBase() {
  // Task 622: the mdrive resolve path never called getFromAcToken, so the
  // token-minted self-heal never armed here and the bare constant was dialed
  // raw (the exact hubcloud.cx ENOTFOUND failure shape). Same TTL'd adopted
  // base as searchHubcloud (Task-343 run-13 ⑦ parity).
  return (__hubcloudBase && Date.now() - __hubcloudBaseAt < HUBCLOUD_BASE_TTL_MS) ? __hubcloudBase : HUBCLOUD_BASE;
}
async function resolveFileUrl(fileId, fileName) {
  const base = currentHubcloudBase();
  const fileUrl = `${base}/drive/${fileId}`;
  // Task 462: preferPlain — same measured class as the archive hop
  // (hubcloud/drive 200 in 709ms guarded vs 30s+ on the older rungs).
  const html = await fetchText(fileUrl, { referer: base + '/', preferPlain: true });

  let gamerUrl = null;
  // Task 343 (run-13 finding ⑤): the var-url value is UPSTREAM-CONTROLLED and
  // gets DIALED — adopt only the END-ANCHORED https gamerxyt bridge family
  // (the same host the href= fallback pattern pins). Anything else (poisoned
  // var-url) is refused and the pinned href shape gets its chance.
  const varUrlMatch = html.match(/var\s+url\s*=\s*'([^']+)'/);
  if (varUrlMatch) {
    try {
      const gu = new URL(varUrlMatch[1]);
      if (gu.protocol === 'https:' && !gu.port && /^(?:[a-z0-9-]+\.)?gamerxyt\.com$/i.test(gu.hostname)) {
        gamerUrl = varUrlMatch[1];
      }
    } catch { /* unparseable var-url — refused */ }
  }
  if (!gamerUrl) {
    const aHrefMatch = html.match(/href="(https:\/\/gamerxyt\.com\/hubcloud\.php\?[^"]+)"/i);
    if (aHrefMatch) gamerUrl = aHrefMatch[1];
  }

  const result = { fileId };

  // File metadata from page
  const sizeMatch = html.match(/File Size[^<]*<i[^>]*>([^<]+)<\/i>/i);
  if (sizeMatch) result.size = sizeMatch[1].trim();
  const typeMatch = html.match(/File Type[^<]*<i[^>]*>([^<]+)<\/i>/i);
  if (typeMatch) result.mimeType = typeMatch[1].trim();

  // Fetch gamerxyt bridge page to find pixel.hubcloud.cx URL
  if (gamerUrl) {
    console.log(`[MoviesDrive]     Following gamerxyt bridge...`);
    try {
      // Task 462: preferPlain — MEASURED (production, Moana-2026 tt27419466,
      // 2026-11-05): this hop tarpits BOTH prior rungs from Render egress
      // (every chain hung "Following gamerxyt bridge…" past the 34s capture
      // cut) while the plain undici class answers the same URL in 0.9-1.6s
      // five-way concurrent. The measured-working transport now dials FIRST;
      // Fetcher/got remain the fallback ladder for the CF-class weather.
      const gamerHtml = await fetchText(gamerUrl, { referer: HUBCLOUD_BASE + '/', preferPlain: true });

      // Task 462: bridge-parse telemetry — the post-1.9.253 production rounds
      // settled 0/4 with zero chain-failure lines visible, and the served-page
      // class became the suspect (a cloudfront JS bootstrap was measured atop
      // the page through one relay). One honest line per bridge parse: bytes +
      // pattern counts, so any future round reads the served-page class
      // straight from the chain's own context.
      console.log(`[MoviesDrive]     bridge parse: ${gamerHtml.length} bytes`
        + ` r2=${(gamerHtml.match(/r2\.cloudflarestorage\.com/gi) || []).length}`
        + ` pd=${(gamerHtml.match(/pixeldrain\.(?:dev|com)\/u\//gi) || []).length}`
        + ` pixel=${(gamerHtml.match(/pixel\.hubcloud\./gi) || []).length}`
        + ` worker=${(gamerHtml.match(/workers\.dev\//gi) || []).length}`
        + ` dlphp=${(gamerHtml.match(/dl\.php\?/gi) || []).length}`);

      // pixel.hubcloud.cx URL → redirects to googleusercontent (preferred — Range via /range-proxy)
      // Task 343 (run-13 finding ⑤): every upstream-adopted URL that later
      // DIALS or SHIPS is policy-checked AT ADOPTION (fail-closed — a refused
      // adoption is as if the regex never matched; the ladders' other
      // candidates carry the chain).
      const pixelMatch = gamerHtml.match(/https:\/\/pixel\.hubcloud\.[a-z]+\/\?id=[A-Za-z0-9:_-]+/i);
      if (pixelMatch) {
        try { result.pixelUrl = assertPublicProbeUrl(pixelMatch[0]); } catch { /* refused */ }
      }

      // Cloudflare worker direct URL (already plays with Range natively)
      if (!result.workerUrl) {
        const workerMatch = gamerHtml.match(
          /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/[A-Za-z0-9:_/-]+\/\d+\/[^"'\s<>]+/i
        );
        if (workerMatch) {
          const candidate = workerMatch[0].replace(/&amp;/g, '&');
          try { result.workerUrl = assertPublicProbeUrl(candidate); } catch { /* refused */ }
        }
      }

      // PixelDrain mirrors — gamerxyt pages list a DEAD DMCA decoy FIRST and
      // the real file SECOND. Collect every candidate; liveness is checked
      // (HEAD) at use time so a dead decoy never ships as a stream.
      if (!result.pixeldrainIds) {
        const pdMatches = [...gamerHtml.matchAll(/https:\/\/pixeldrain\.[a-z]+\/u\/([A-Za-z0-9]+)/gi)];
        result.pixeldrainIds = [...new Set(pdMatches.map(m => m[1]))];
      }

      // Task 184: NEW bridge layout (measured on 2026-10 Spidey post) — the
      // pixel.hubcloud hop is GONE from the page; the primary deliverable is
      // now a presigned Cloudflare R2 URL (8h TTL, response-content-disposition
      // carries the real filename) plus the pixeldrain mirror and an hbplay
      // player wrapper. The R2 bucket answers real 206s to GET+Range (measured:
      // 206, content-range 0-1023/544233933) — a SEEKABLE direct card. HEAD
      // 403s on presigned GET-only URLs, so liveness must use the range probe.
      if (!result.r2Url) {
        const r2Match = gamerHtml.match(/https:\/\/[a-z0-9-]+\.r2\.cloudflarestorage\.com\/[^"'\s<>]+/i);
        if (r2Match) {
          const candidate = r2Match[0].replace(/&amp;/g, '&');
          try { result.r2Url = assertPublicProbeUrl(candidate); } catch { /* refused */ }
        }
      }

      // GPDL URL (10Gbps server)
      if (!result.gpdlUrl) {
        const gpdlMatch2 = gamerHtml.match(/https:\/\/gpdl\.hubcloud\.[a-z]+\/\?id=[A-Za-z0-9:]+/i);
        if (gpdlMatch2) {
          try { result.gpdlUrl = assertPublicProbeUrl(gpdlMatch2[0]); } catch { /* refused */ }
        }
      }
    } catch (e) {
      console.log(`[MoviesDrive]     Gamerxyt fetch failed: ${e.message.slice(0, 60)}`);
    }
  }

  return result;
}

// ─── Follow pixel.hubcloud.cx redirect chain to final googleusercontent URL ─
// Chain: pixel.hubcloud.cx → 302 → pixel.<name>.workers.dev → 302 →
//        gamerxyt.com/dl.php?link=<googleusercontent_url>
// The final googleusercontent URL is the DIRECT playable MKV.
async function resolvePixelToDirect(pixelUrl) {
  return await fetchRedirectChain(pixelUrl, 5);
}

// ─── Build Stremio stream object ──────────────────────────────────────────
function buildStream(url, info, quality, language, source, size, fileName, isAnime) {
  const isHls = url.includes('.m3u8');
  const isMkv = isGoogleusercontentUrl(url) || isPixeldrainUrl(url) ||
                url.includes('matroska') || url.includes('.mkv') || isWorkersDevUrl(url);

  // Enriched metadata from filename
  const fullText = `${fileName} ${info.title} ${quality} ${language}`;
  const codec = detectCodec(fullText);
  const sourceType = detectSourceType(fullText);
  const hdr = detectHdr(fullText);
  const sizeInfo = detectSize(fullText) || (size ? { raw: size } : null);
  const fileSizeBytes = sizeInfo ? sizeInfo.bytes : undefined;

  // Subtitles detection from filename (ESub = English subtitles embedded)
  const hasSubs = /esub|subs?|english\s*sub/i.test(fullText);

  const titleSuffix = sizeInfo ? ` [${sizeInfo.raw}]` : '';
  const audioTag = isAnime ? `[${language}]` : `[${language}]`;
  const hdrTag = hdr ? ` ${hdr}` : '';

  return {
    name: `${PROVIDER_NAME} | ${quality} | ${language} | ${source}`,
    title: `${info.title}${info.year ? ` (${info.year})` : ''}${titleSuffix} [MoviesDrive ${quality} ${sourceType} ${codec}${hdrTag} ${language}]`,
    url,
    quality,
    type: isHls ? 'application/vnd.apple.mpegurl'
                : (isMkv ? 'video/x-matroska' : 'video/mp4'),
    behaviorHints: {
      bingeGroup: `moviesdrive-${quality.toLowerCase()}-${source}`,
      proxyHeaders: {
        request: {
          'User-Agent': UA,
          'Referer': isPixeldrainUrl(url) ? 'https://pixeldrain.dev/'
                    : isGoogleusercontentUrl(url) ? 'https://gamerxyt.com/'
                    : HUBCLOUD_BASE + '/',
        },
      },
    },
    // Enriched metadata (parsed by ESM wrapper)
    _codec: codec,
    _sourceType: sourceType,
    _hdr: hdr,
    _language: language,
    _fileSize: fileSizeBytes,
    _isAnime: isAnime,
    _hasSubs: hasSubs,
    _fileName: fileName,
  };
}

// ─── Main entry point ─────────────────────────────────────────────────────
// ─── Bounded-concurrency map (keeps hubcloud happy — no unbounded burst) ───
async function mapPool(items, limit, fn, outArr) {
  // Task 33: accepts an optional pre-created out array so the caller can
  // race the pool against a deadline and snapshot whichever quality chains
  // resolved in time (deadline-driven partial delivery — see getStreams).
  const out = outArr || new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx], idx); } catch (e) { out[idx] = null; }
    }
  }));
  return out;
}

// ─── Discovery / pool caches (Task 34) ─────────────────────────────────────
// Production (Render 0.1-CPU) timeline for a cold request: the discovery
// half (TMDB → site search → post page → hubcloud token → search API) costs
// 8-15s of the 21s resolve budget, so the wrapper's retry-on-empty re-ran
// that whole half before the quality pool even started, then hit the 30s
// wrapper race cap with 0-1 cards (production /debug/stream: count=0-1 at
// durationMs≈23s while the same title resolved 4 streams in 3-6s from
// sandbox). Two in-process caches make retry sweeps cheap and safe:
//   - _discoveryCache: search+page+token results keyed per title — a retry
//     skips straight to the quality pool
//   - _poolCache: the LIVE pool promise + its out array — a retry RESUMES
//     the same pool (harvesting chains that kept resolving in the
//     background after the first deadline race returned) instead of
//     doubling upstream load with a parallel pool
const MDV2_CACHE_TTL_MS = parseInt(process.env.MDV2_CACHE_TTL_MS, 10) || (10 * 60 * 1000);
const _discoveryCache = new Map(); // key -> {expires, info, best, qualityLinks, isAnime}
const _poolCache = new Map();      // key -> {expires, poolPromise, poolOut}
function mdv2CacheKey(tmdbId, isTV, season, episode) {
  return tmdbId + '|' + (isTV ? 'tv' : 'movie') + '|' + (season || '') + '|' + (episode || '');
}
function mdv2CacheSet(map, key, value) {
  for (const [k, v] of map) if (v.expires <= Date.now()) map.delete(k);
  if (map.size > 64) map.delete(map.keys().next().value);
  map.set(key, Object.assign(value, { expires: Date.now() + MDV2_CACHE_TTL_MS }));
}
function mdv2CacheLive(entry) {
  return !!entry && entry.expires > Date.now();
}

async function discoverContent(tmdbId, type, season, episode, cacheKey) {
  const cachedDiscovery = _discoveryCache.get(cacheKey);
  if (mdv2CacheLive(cachedDiscovery)) {
    console.log(`[MoviesDrive] ♻ Discovery cache hit — ${cachedDiscovery.qualityLinks.length} quality link(s), skipping search+page hops`);
    return cachedDiscovery;
  }
  _poolCache.delete(cacheKey); // a live pool belongs to the old discovery — drop it

  // 1. Get TMDB info (with genres for anime detection)
  const info = await getTMDBInfo(tmdbId, type);
  if (!info) {
    console.log('[MoviesDrive] TMDB fetch failed');
    return null;
  }
  // Detect anime: Animation genre (16) or Japanese original language
  const isAnime = (info.genres || []).includes(16) || info.originalLanguage === 'ja';
  console.log(`[MoviesDrive] TMDB: ${info.title}${info.year ? ` (${info.year})` : ''}` +
              ` IMDB: ${info.imdbId || 'N/A'}${isAnime ? ' [ANIME]' : ''}`);

  // 2. Search MoviesDrive (Task 24: wp-json search controller; search.php is
  //    broken upstream and returns the same latest posts for every query).
  //    Query ladder: full title → (short title ∥ imdb id) — Task 33 runs the
  //    two fallbacks CONCURRENTLY instead of sequentially: each search is a
  //    network round-trip that costs seconds on Render, and the old serial
  //    ladder could burn ~24s of the source budget before any resolution
  //    work even started.
  const isTV = type === 'tv' || type === 'series';
  let searchResults = await searchMoviesdrive(info.title, 10);
  let picked = pickBestPost(searchResults, info, isTV);
  if (!picked) {
    // index-gap fallback: drop everything after the first colon/dash segment
    const shortTitle = info.title.split(/[:–—-]/)[0].trim();
    const wantShort = shortTitle && shortTitle.toLowerCase() !== info.title.toLowerCase();
    if (wantShort || info.imdbId) {
      const [altResults, imdbResults] = await Promise.all([
        wantShort ? searchMoviesdrive(shortTitle, 10) : Promise.resolve(null),
        info.imdbId ? searchMoviesdrive(info.imdbId, 10) : Promise.resolve(null),
      ]);
      if (altResults) {
        picked = pickBestPost(altResults, info, isTV);
        if (picked) console.log(`[MoviesDrive] Short-title fallback "${shortTitle}" matched: ${picked.title.slice(0, 50)}`);
      }
      if (!picked && imdbResults) {
        picked = imdbResults.find(r => r.imdbId === info.imdbId) || null;
      }
    }
  }
  if (!picked) {
    console.log(`[MoviesDrive] No confident match for "${info.title}" — refusing to serve a wrong-title post`);
    return null;
  }
  const best = picked;
  console.log(`[MoviesDrive] Best match: ${best.title.slice(0, 60)} (${best.permalink})`);

  // 3. Fetch movie page and extract download links (one per quality)
  let downloadLinks;
  try {
    downloadLinks = await getDownloadLinks(best.permalink, season, episode);
  } catch (e) {
    console.log(`[MoviesDrive] Failed to fetch movie page: ${e.message}`);
    return null;
  }
  if (downloadLinks.length === 0) {
    console.log('[MoviesDrive] No download links found on movie page');
    return null;
  }
  console.log(`[MoviesDrive] Found ${downloadLinks.length} download link(s)`);

  // 4. For each quality link, resolve to a playable URL via hubcloud.cx.
  // Distinct qualities resolve CONCURRENTLY (pool of 3): each quality needs
  // 4-6 sequential upstream fetches (token → search → file page → gamerxyt →
  // pixel chain), so serial resolution of 4+ qualities regularly blew past
  // the source time budget and shipped a truncated set.
  const seenQualities = new Set();
  const qualityLinks = [];
  for (const link of downloadLinks) {
    const quality = link.quality || detectQuality(link.text);
    if (seenQualities.has(quality)) continue;
    seenQualities.add(quality);
    qualityLinks.push({ link, quality });
  }

  // Cache only SUCCESSFUL discovery — a failed crawl must stay uncached so
  // the next sweep retries the real hops.
  if (qualityLinks.length > 0) {
    mdv2CacheSet(_discoveryCache, cacheKey, { info, best, qualityLinks, isAnime });
  }
  return { info, best, qualityLinks, isAnime };
}

async function getStreams(tmdbId, type, season, episode) {
  const startedAt = Date.now();
  tmdbId = String(tmdbId);
  const isTV = type === 'tv' || type === 'series';
  const cacheKey = mdv2CacheKey(tmdbId, isTV, season, episode);
  console.log(`[MoviesDrive] Request: tmdb=${tmdbId} type=${type}` +
              (isTV ? ` S${season}E${episode}` : ''));

  // Task 34: discovery (TMDB → site search → post page → quality links)
  // moved to discoverContent() with a 10-min TTL cache — retry sweeps skip
  // the slow discovery half (8-15s on Render) and go straight to the pool.
  const discovery = await discoverContent(tmdbId, type, season, episode, cacheKey);
  if (!discovery) return [];
  const { info, best, qualityLinks, isAnime } = discovery;

  const resolveQualityLink = async ({ link, quality }) => {
    const language = detectLanguage(link.text + ' ' + best.title, isAnime);
    console.log(`[MoviesDrive] Resolving ${quality} ${language}...`);
    try {
      let fileId = null;
      let fileName = '';

      if (link.type === 'tv' || link.type === 'mdrive') {
        // TV show OR movie on mdrive.lol: link.url is a mdrive.lol archive page
        // For TV: resolve specific episode
        // For movies: the archive page has a single file (or episode 1)
        console.log(`[MoviesDrive]   Resolving from mdrive.lol archive...`);
        const epInfo = await resolveTvEpisode(link.url, season || 1, episode || 1, quality);
        if (!epInfo) {
          console.log(`[MoviesDrive]   ✗ Could not find episode ${episode || 1} on archive page`);
          return null;
        }
        fileId = epInfo.fileId;
        fileName = epInfo.fileName || `S${season || 1}E${episode || 1} ${quality}`;
        console.log(`[MoviesDrive]   ✓ File ID: ${fileId}`);
      } else {
        // Movie or TV: link.url is a hubcloud search-recover URL
        // For TV shows, the search returns individual episodes — filter by
        // episode number when season/episode are specified.
        const token = await getFromAcToken(link.url);
        console.log(`[MoviesDrive]   ✓ Token: ${token.slice(0, 30)}...`);

        // IMPORTANT: Use info.title (clean TMDB title like "Naruto" or "Inception")
        // NOT best.title (which is the full page title like "Download Naruto
        // (Season 1 - 9) Hindi Dubbed Complete Anime WEB Series 480p | 720p")
        // The long title makes hubcloud fuzzy matching return wrong files.
        const titleClean = info.title
          .replace(/^Download\s+/i, '')
          .replace(/\s*\(?\d{4}\)?\s*/g, ' ')
          .replace(/\s*\[.*?\]\s*/g, ' ')
          .replace(/\s*\{.*?\}\s*/g, ' ')
          .replace(/\s*(?:WEB-DL|BluRay|AMZN|WEBRip|HDRip).*$/i, '')
          .replace(/\s*\(Season.*$/i, '') // strip "(Season 1-9)" from TV titles
          .replace(/\s*Complete.*$/i, '') // strip "Complete Anime WEB Series"
          .trim();
        const qNum = quality.replace('p', '');
        const searchQ = `${titleClean} ${qNum}p`;
        console.log(`[MoviesDrive]   Searching hubcloud for: "${searchQ}"`);

        const hits = await searchHubcloud(token, searchQ);
        if (hits.length === 0) {
          console.log(`[MoviesDrive]   ✗ No files found in hubcloud search`);
          return null;
        }

        // Pick the best match — prefer the one with the right quality in the filename
        // AND that mentions the title (avoids picking unrelated files from same search)
        const titleLower = titleClean.toLowerCase();
        const titleFirstWord = titleLower.split(/\s+/)[0];
        let qualityHits = hits.filter(h => {
          const fn = (h.file_name || '').toLowerCase();
          const hasQuality = fn.includes(qNum) ||
                            (quality === '2160p' && fn.includes('4k'));
          const hasTitle = fn.includes(titleLower) ||
                          (titleFirstWord.length > 3 && fn.includes(titleFirstWord));
          return hasQuality && hasTitle;
        });

        // For TV shows with episodes: filter by episode number
        // Filename format: "Naruto Shippuden - E360 .1080p BD x264 Multi Audio. AAC 2.0 ESub-MoviesDrives.CV.mkv"
        // or "Naruto S01E01 ... 1080p ..."
        let target = null;
        if (season != null && episode != null) {
          const epNum = parseInt(episode, 10);
          // Look for episode markers: E01, E001, Ep01, Episode 1, S01E01, S1E1
          const epRegexes = [
            new RegExp(`[sS]0?${season}[eE]0?${epNum}\\b`),  // S01E01
            new RegExp(`\\b[eE]p?0?${epNum}\\b`),             // E01, Ep01
            new RegExp(`\\b[eE]${epNum}\\b`),                  // E1 (no leading zero)
            new RegExp(`Episode\\s+${epNum}\\b`, 'i'),         // Episode 1
          ];
          const findEpMatch = (hits) => hits.filter(h => epRegexes.some(re => re.test(h.file_name || '')));
          let epMatches = findEpMatch(qualityHits);
          // Task 24: hubcloud's global index ranks the LATEST episode first
          // (e.g. "Naruto Shippuden - E360" for an S01E01 request). If the
          // first sweep has no episode match, retry the search with an
          // episode-targeted query before giving up.
          if (epMatches.length === 0) {
            // Task 41b: hubcloud's search tokenizes bare "E1"/"E01" badly — the
            // retry query floods with unrelated movie files (reproduced on the
            // Demon Slayer S1-4 post: "…Yaiba E1 1080p" → 20 Infinity-Castle
            // hits, zero episodes) while the SxxExx form pinpoints the exact
            // episode file ("…Yaiba S01E01 1080p" → 1 hit). Retry with BOTH
            // forms, zero-padded SxxExx first.
            const sPad = String(season).padStart(2, '0');
            const ePad = String(epNum).padStart(2, '0');
            const epQuery = `${titleClean} S${sPad}E${ePad} ${qNum}p`;
            console.log(`[MoviesDrive]   ⚠ No episode ${epNum} in first sweep, retrying: "${epQuery}"`);
            const epHits = await searchHubcloud(token, epQuery);
            const epQualityHits = epHits.filter(h => {
              const fn = (h.file_name || '').toLowerCase();
              return fn.includes(qNum) || (quality === '2160p' && fn.includes('4k'));
            });
            epMatches = findEpMatch(epQualityHits.length ? epQualityHits : epHits);
            if (epMatches.length === 0) {
              const epQuery2 = `${titleClean} E${epNum} ${qNum}p`;
              const epHits2 = await searchHubcloud(token, epQuery2);
              const epQualityHits2 = epHits2.filter(h => {
                const fn = (h.file_name || '').toLowerCase();
                return fn.includes(qNum) || (quality === '2160p' && fn.includes('4k'));
              });
              epMatches = findEpMatch(epQualityHits2.length ? epQualityHits2 : epHits2);
            }
          }
          if (epMatches.length > 0) {
            target = epMatches[0];
            console.log(`[MoviesDrive]   ✓ Matched episode ${epNum}: ${target.file_name.slice(0, 60)}`);
          } else {
            // Refuse: serving the latest episode (or an unrelated movie file)
            // labeled as S01E01 is exactly the mismatch this Task 24 fix
            // removes. Zero wrong-episode streams beats one more stream.
            console.log(`[MoviesDrive]   ✗ No episode ${epNum} file found — refusing wrong-episode fallback`);
            return null;
          }
        }
        if (!target) {
          // Movie path: post title already matched + quality filter applied,
          // so the top hit is safe (this fallback only ever runs for movies).
          target = qualityHits[0] || hits[0];
        }
        fileName = target.file_name || '';
        console.log(`[MoviesDrive]   ✓ Found: ${fileName.slice(0, 60)}`);

        fileId = target.url.match(/\/drive\/([A-Za-z0-9_]+)/)?.[1];
      }

      if (!fileId) {
        console.log(`[MoviesDrive]   ✗ Could not extract file ID`);
        return null;
      }

      // Step 4c: Resolve the file URL to direct download URLs
      const resolved = await resolveFileUrl(fileId, fileName);
      if (!resolved.pixelUrl && !resolved.gpdlUrl && !resolved.workerUrl && !resolved.pixeldrainUrl && !resolved.r2Url) {
        console.log(`[MoviesDrive]   ✗ No playable URL found on file page`);
        return null;
      }

      // Task 172 candidate order (replaces the old pixel→worker→gpdl→pd
      // "last resort" ladder): liveness-verified SEEKABLE mirrors first
      // (PixelDrain 206-native → range-native worker → gpdl non-google),
      // googleusercontent last. See the SEEKABLE-FIRST note below.
      let playUrl = null;
      let source = null;
      let googleUrl = null; // Task 172: the resolved googleusercontent URL (non-seekable fallback class)
      let workerAliveUrl = null; // Task 172: a liveness-verified range-native worker URL
      if (resolved.pixelUrl) {
        console.log(`[MoviesDrive]   Following pixel.hubcloud.cx redirect chain...`);
        let finalUrl = await resolvePixelToDirect(resolved.pixelUrl);
        if (!(finalUrl && (isGoogleusercontentUrl(finalUrl) || isWorkersDevUrl(finalUrl)))) {
          // The pixel chain occasionally hiccups (worker 5xx / slow hop) —
          // one retry before falling back to weaker mirrors
          finalUrl = await resolvePixelToDirect(resolved.pixelUrl);
        }
        // Task 343 (run-13 hardening rider, cjs:1412-1418 class): the class
        // gates are HOST-ANCHORED (isGoogleusercontentUrl / isWorkersDevUrl)
        // — the old url.includes() checks answered a query-substring
        // ride-along as the class and mislabeled/misrouted the card.
        if (finalUrl && (isGoogleusercontentUrl(finalUrl) || isWorkersDevUrl(finalUrl))) {
          if (isWorkersDevUrl(finalUrl)) workerAliveUrl = finalUrl; // the chain's last hop IS a range-native worker
          else googleUrl = finalUrl;
        }
      }
      if (!workerAliveUrl && resolved.workerUrl) {
        // Task 172: a STANDALONE worker URL from the gamer page — verify it
        // serves before trusting it (dead workers ship dead cards).
        if (await headOk(resolved.workerUrl)) workerAliveUrl = resolved.workerUrl;
      }
      let gpdlTarget = null;
      if (resolved.gpdlUrl) {
        // Task 34: gpdl-class URL → decode gamerxyt bridge / probe worker
        // liveness; fall through to PixelDrain mirrors when dead/unusable
        gpdlTarget = await resolveGpdlTarget(resolved.gpdlUrl);
        if (!gpdlTarget) console.log(`[MoviesDrive]   ✗ GPDL dead/unusable, trying PixelDrain mirrors`);
      }
      // Task 184: NEW-bridge primary — the presigned R2 bucket URL. The
      // bridge page no longer carries the pixel.hubcloud hop, so without
      // this the whole chain dead-ends ("No playable URL found"). R2 is the
      // hubcloud-hosted file itself, range-native (206 measured) and
      // seekable — it slots into the Task 172 SEEKABLE-FIRST ladder right
      // after a live pixeldrain mirror and ahead of range workers.
      let r2AliveUrl = null;
      if (resolved.r2Url) {
        if (await rangeOk(resolved.r2Url)) r2AliveUrl = resolved.r2Url;
        else console.log(`[MoviesDrive]   ✗ R2 mirror dead/expired, skipping`);
      }
      // Task 172: liveness-verified PixelDrain mirrors — probed ONCE here and
      // reused for BOTH the seekable-primary preference and the extra card.
      let pdAliveUrl = null;
      if (resolved.pixeldrainIds && resolved.pixeldrainIds.length > 0) {
        for (const pdId of resolved.pixeldrainIds) {
          const pdUrl = `https://pixeldrain.dev/api/file/${pdId}`;
          if (await headOk(pdUrl)) { pdAliveUrl = pdUrl; break; }
          console.log(`[MoviesDrive]   ✗ PixelDrain ${pdId} dead (DMCA decoy), skipping`);
        }
      }

      // Task 172: SEEKABLE-FIRST primary. googleusercontent serves the player
      // a 200-no-range open response → libavformat marks the stream
      // non-seekable (linear playback only — the user's "moviesdrive can't
      // seek" report). PixelDrain answers real 206s (measured: 206 +
      // Accept-Ranges on a 1.26GB mkv) and Cloudflare workers are range-native
      // by construction. When a LIVE range-friendly mirror exists for the
      // SAME file it becomes the PRIMARY card — seeking works out of the box
      // (auto-play picks the first card) — while the googleusercontent URL is
      // still shipped as a fallback card, so the 4K delivery the user knows
      // never disappears (a mirror dying between resolve and play falls back
      // to the card that always played). With no live mirror, google remains
      // primary exactly as before.
      if (pdAliveUrl) {
        playUrl = pdAliveUrl;
        source = 'PixelDrain';
      } else if (r2AliveUrl) {
        playUrl = r2AliveUrl;
        source = 'R2-Direct';
      } else if (workerAliveUrl) {
        playUrl = workerAliveUrl;
        source = 'Cloudflare-Worker';
      } else if (gpdlTarget && gpdlTarget.url && !isGoogleusercontentUrl(gpdlTarget.url)) {
        playUrl = gpdlTarget.url;
        source = gpdlTarget.source;
      } else if (gpdlTarget && gpdlTarget.url) {
        playUrl = gpdlTarget.url;
        source = gpdlTarget.source;
        if (isGoogleusercontentUrl(playUrl)) googleUrl = playUrl; // bridge decoded to google
      } else if (googleUrl) {
        playUrl = googleUrl;
        source = 'GDrive';
      }
      if (playUrl) console.log(`[MoviesDrive]   ✓ ${source}${(pdAliveUrl || workerAliveUrl) ? ' (seekable mirror live)' : ''}: ${playUrl.slice(0, 80)}...`);
      if (!playUrl) {
        console.log(`[MoviesDrive]   ✗ Could not resolve to a playable URL`);
        return null;
      }

      const primary = buildStream(playUrl, info, quality, language, source, resolved.size || '', fileName, isAnime);

      // Task 172: ship the googleusercontent URL as a FALLBACK card whenever
      // it resolved but a seekable mirror won the primary slot — the 4K
      // linear-playback card the user has always had stays available (a
      // mirror can be DMCA'd between resolve and play; google tokens expire
      // on their own clock — each card covers the other's failure class).
      let gFallback = null;
      if (googleUrl && !isGoogleusercontentUrl(playUrl)) {
        gFallback = buildStream(googleUrl, info, quality, language, 'GDrive', resolved.size || '', fileName, isAnime);
        console.log(`[MoviesDrive]   ✓ GDrive fallback card shipped (seekable primary active)`);
      }

      // Task 41: ship a liveness-verified PixelDrain mirror as an EXTRA card
      // when the gamer page carries one AND the primary is NOT already that
      // mirror (Task 172: a live mirror is now the seekable PRIMARY; this
      // extra only fires when the primary is google/worker/gpdl class and a
      // SECOND pd mirror exists). PixelDrain is the most robust delivery
      // path for players — the file is fetched client-side with native Range
      // support, no addon proxy hop and no expiring googleusercontent token
      // (the 403/502-at-play class). Probe verdict is cached (pdAliveCached)
      // so steady-state adds zero latency.
      // Task 165: the gamer bridge page lists mirrors in arbitrary order and
      // the FIRST one is frequently a DMCA-deleted decoy (measured live:
      // negn6f 404 not_found while the very next id on the same page served
      // the 7.59GB 2160p file with native 206) — the old single find() picked
      // the dead id and gave up, starving every request of the seekable
      // mirror class. Iterate ALL mirror ids; first liveness-verified one wins.
      let pdExtra = null;
      if (resolved.pixeldrainIds && resolved.pixeldrainIds.length > 0 && !isPixeldrainUrl(playUrl)) {
        for (const pdId of resolved.pixeldrainIds) {
          if (playUrl.includes(pdId)) continue;
          if (await pdAliveCached(pdId)) {
            pdExtra = buildStream(`https://pixeldrain.dev/api/file/${pdId}`, info, quality, language, 'PixelDrain', resolved.size || '', fileName, isAnime);
            console.log(`[MoviesDrive]   ✓ PixelDrain mirror alive: ${pdId}`);
            break;
          }
          console.log(`[MoviesDrive]   ✗ PixelDrain mirror dead/unverified: ${pdId}`);
        }
      }
      if (gFallback) return [primary, gFallback, ...(pdExtra ? [pdExtra] : [])];
      return pdExtra ? [primary, pdExtra] : primary;
    } catch (e) {
      console.log(`[MoviesDrive]   ✗ Resolution failed: ${e.message.slice(0, 80)}`);
      return null;
    }
  };

  // Task 33: deadline-driven partial delivery. Each quality chain is 5-8
  // sequential upstream fetches; on Render's 0.1-CPU instances a chain can
  // take 20-40s while the wrapper's race cap is 30s — the old all-or-nothing
  // await meant one slow chain discarded even the chains that HAD finished
  // (production /debug/stream showed durationMs≈32.6s with count 0 while the
  // same title resolved 4 streams in 3.3s from sandbox). Race the pool
  // against a deadline and deliver whichever chains resolved in time:
  // 1-2 cards beat zero. Env-tunable for ops tuning without a redeploy.
  //
  // Task 87 (2026-10-01) — "has up to 4K movies but the 4K never returns":
  // production evidence (Toy Story 5 /debug/source, warm, twice):
  // "Resolve deadline (13999ms) — delivering 3/4 resolved chain(s)" with
  // Quality: 1080p/720p/480p — the 2160p chain NEVER made any window. Cause:
  // mapPool ran links in POST-PAGE ORDER (480p, 720p, 1080p, 2160p) with
  // concurrency 3, so the 4K chain only started once a slower chain freed a
  // slot (~14s into the pool on prod) and then always missed the deadline.
  // FIX 1: resolve the pool in QUALITY RANK ORDER (2160p first) — under any
  // deadline cut, the truncation lands on the LOWEST quality, never 4K.
  // FIX 2: deadline 14s → 18s (prod chains measure ~13-14s each; 14s left
  // ~0 margin for the 4K chain even when started first, and the resolver's
  // real windows are the 35s source cap / 40s client budget — the old "15s
  // client budget" rationale no longer applies). Wrapper race 32s unchanged.
  const QUALITY_RANK = { '2160p': 0, '1080p': 1, '720p': 2, '480p': 3, '360p': 4 };
  qualityLinks.sort((x, y) => (QUALITY_RANK[x.quality] ?? 99) - (QUALITY_RANK[y.quality] ?? 99));
  // Task 460 (2026-11-05) — production /debug/source on the 0.1-CPU instance
  // measured the whole window deliver 0/4 resolved chains on Moana 2026 while
  // the identical chain took 6.4s sandbox: chains measure ~20-30s on Render
  // (5-8 sequential fetch+parse hops × 3-6s CPU) against an 18s window that
  // INCLUDES discovery — every cold sweep truncated to zero, and the user saw
  // "MoviesDrive not returning any streams". 26s gives the first window the
  // chain budget the Task-87 measurements said chains actually need; quality-
  // rank order (2160p first) already guarantees any truncation lands on the
  // lowest quality, and the deadline race still delivers partials the moment
  // chains land when the pool settles early. Env-tunable unchanged.
  const RESOLVE_DEADLINE_MS = parseInt(process.env.MDV2_RESOLVE_DEADLINE_MS, 10) || 26000;
  const resolveBudgetMs = Math.max(3000, RESOLVE_DEADLINE_MS - (Date.now() - startedAt));
  // Task 34: pool continuation — if a previous sweep for this title is
  // still resolving (its deadline race returned early and the wrapper is
  // retrying), RESUME the live pool instead of starting a parallel one:
  // chains that kept resolving in the background are harvested, and
  // hubcloud/gamerxyt are not hit with a duplicate burst.
  let poolOut;
  let poolPromise;
  const livePool = _poolCache.get(cacheKey);
  if (mdv2CacheLive(livePool) && livePool.poolOut.length === qualityLinks.length) {
    poolOut = livePool.poolOut;
    poolPromise = livePool.poolPromise;
    console.log('[MoviesDrive] ♻ Pool continuation — resuming in-flight quality pool');
  } else {
    poolOut = new Array(qualityLinks.length);
    // Task 87: HARD PER-CHAIN CAP. The 4K chain on prod stalled 70s+ inside
    // the pixel.hubcloud hop (zombie item) — the pool then never settles,
    // every continuation sweep delivered 3/4 forever, and the user's 4K never
    // shipped. The cap bounds each chain; the plain-fetch hop fallback above
    // is the primary cure, this is the seatbelt.
    // Task 461 (2026-11-05, measured on live Render post-Task-460): 26s was
    // BELOW the floor the chains now need — production /debug/source for
    // Moana 2026 (tt27419466) measured the whole window deliver 0/4 chains at
    // 34.2s with chains still mid-gamerxyt-bridge at cutoff, and the
    // settled-0/4 path then DROPPED the pool cache every round ("fresh
    // retry") so the background harvest NEVER accumulated: MoviesDrive
    // shipped zero cards for the title on every round forever (the sandbox
    // resolves the identical chain in 6.4s — this is the 0.1-CPU hop class,
    // not an upstream block). 44s lets the slow-but-alive chains actually
    // settle in the BACKGROUND (the in-request window is unchanged: 26s
    // resolve deadline / 34s wrapper race both fire first), the pool cache
    // keeps the harvested chains (10min TTL), and the next open resumes the
    // live pool and delivers them — the documented "nothing is discarded"
    // contract every other multi-hop source already rides. A zombie hop still
    // cannot wedge the pool (bounded at 44s), it can only delay the cache
    // fill, never the user's response. Env-tunable for ops.
    // Task 461 production re-measure: 44s STILL truncated the slow-but-alive
    // chains — each hop carries a 3-transport ladder (fetcher 10s → got-scraping
    // 10s → plain-fetch 10s = 30s for ONE tarpitted hop) and the gamerxyt bridge
    // tarpits got-scraping from Render's IP (the measured 2026-10-01 class), so a
    // chain realistically needs 48-68s there. 75s covers it; 2 pool waves stay
    // bounded at ~150s in the BACKGROUND only (the user's response is unchanged:
    // the 26s deadline and 34s wrapper race both fire first).
    const CHAIN_CAP_MS = Math.max(26000, parseInt(process.env.MDV2_CHAIN_CAP_MS, 10) || 75000);
    poolPromise = mapPool(qualityLinks, 3, async (link) => {
      let settled = false;
      const tChain = Date.now();
      const out = await Promise.race([
        resolveQualityLink(link).then(v => { settled = true; return v; }),
        new Promise(r => setTimeout(() => r(settled ? undefined : null), CHAIN_CAP_MS)),
      ]);
      // Task 462: per-chain settle telemetry — the post-1.9.253 rounds left
      // the pool pending past +60s with every hop timeout-bounded; this line
      // names WHICH quality settled, as WHAT (card/cap-null), in how long.
      try {
        const q = link.quality || '?';
        if (!settled) console.log(`[MoviesDrive]     chain[${q}] HARD-CAP ${CHAIN_CAP_MS}ms — racing on`);
        else {
          const cards = Array.isArray(out) ? out.length : (out ? 1 : 0);
          console.log(`[MoviesDrive]     chain[${q}] settled: ${cards} card(s) in ${Date.now() - tChain}ms`);
        }
      } catch { /* telemetry never breaks the pool */ }
      return out;
    }, poolOut);
    // Defensive: the pool never rejects (per-item try/catch), but an unhandled
    // rejection after the deadline race has already returned would crash Node.
    poolPromise.catch(() => {});
    mdv2CacheSet(_poolCache, cacheKey, { poolPromise, poolOut });
    // Task 87: when the pool completes in the BACKGROUND with missing qualities
    // (hard-cap / upstream refusal), drop the cache entry immediately so the
    // next sweep builds a FRESH pool instead of resuming the gapped one for
    // the whole 10min TTL (which permanently locked the user's 4K out).
    poolPromise.then(() => {
      if (poolOut.filter(Boolean).length < qualityLinks.length) {
        const cur = _poolCache.get(cacheKey);
        if (cur && cur.poolPromise === poolPromise) _poolCache.delete(cacheKey);
      }
    }).catch(() => {});
  }
  const raceWinner = await Promise.race([
    poolPromise,
    new Promise(r => setTimeout(() => r('__deadline__'), resolveBudgetMs)),
  ]);
  if (raceWinner === '__deadline__') {
    console.log(`[MoviesDrive] ⏱ Resolve deadline (${resolveBudgetMs}ms) — delivering ${poolOut.filter(Boolean).length}/${qualityLinks.length} resolved chain(s)`);
  } else if (poolOut.filter(Boolean).length < qualityLinks.length) {
    // Task 87: the pool SETTLED with missing qualities (a chain hit the hard
    // cap / upstream refused). Drop the cached pool so the next sweep starts a
    // FRESH pool — resuming a settled pool would re-deliver the same gap for
    // the whole 10min pool TTL and permanently lock the 4K out of the title.
    _poolCache.delete(cacheKey);
    console.log(`[MoviesDrive] pool settled ${poolOut.filter(Boolean).length}/${qualityLinks.length} — dropping pool cache for a fresh retry`);
  }
  const resolvedStreams = (raceWinner === '__deadline__' ? poolOut.slice() : raceWinner).filter(Boolean);

  const allStreams = [];
  const seenUrls = new Set();
  // Task 41: flat() — resolveQualityLink now returns [primary, pdExtra] pairs
  // (PixelDrain mirror alongside the primary card); objects pass through
  // unchanged so pre-Task-41 single-object returns stay compatible.
  for (const s of resolvedStreams.flat()) {
    if (!s || !s.url || seenUrls.has(s.url)) continue;
    seenUrls.add(s.url);
    allStreams.push(s);
  }

  // Sort by quality (4K first)
  const qOrder = { '2160p': 0, '1080p': 1, '720p': 2, '480p': 3, '360p': 4 };
  // NB: use ?? not || — the 2160p rank is 0 (falsy) and || would demote 4K
  // to the "unknown" bucket, sorting it LAST instead of first
  allStreams.sort((a, b) => (qOrder[a.quality] ?? 99) - (qOrder[b.quality] ?? 99));

  console.log(`[MoviesDrive] ✅ ${allStreams.length} playable stream(s) total`);
  const counts = {};
  for (const s of allStreams) counts[s.quality] = (counts[s.quality] || 0) + 1;
  if (Object.keys(counts).length > 0) {
    console.log('[MoviesDrive] Quality: ' +
                Object.entries(counts).map(([k,v]) => `${k}=${v}`).join(', '));
  }
  return allStreams;
}

// Task 462: read-only peek for the play-time page-card (MoviesDriveV2.js
// wrapper). Reports the qualities DISCOVERED upstream but NOT yet shipped by
// the pool — (a) still-resolving chains (their poolOut slot is an unsettled
// hole) or (b) a pool that dropped with gaps — so the wrapper can mint a /dl
// page-card that resolves the missing quality on the PLAYER's patient clock
// instead of the 26s stream window. Empty when discovery has no such quality
// at all (no false promises) or the pool already shipped it.
function peekPendingQualities(tmdbId, type, season, episode) {
  try {
    const cacheKey = mdv2CacheKey(String(tmdbId), type === 'tv' || type === 'series', season, episode);
    const disc = _discoveryCache.get(cacheKey);
    if (!mdv2CacheLive(disc)) return [];
    const links = disc.qualityLinks || [];
    const livePool = _poolCache.get(cacheKey);
    if (!mdv2CacheLive(livePool)) {
      // pool dropped (settled-gap / fresh-retry) → nothing from this
      // discovery has shipped yet; every discovered quality is pending
      return links.map(l => l.quality);
    }
    return links
      .map((l, i) => (livePool.poolOut[i] === undefined ? l.quality : null))
      .filter(Boolean);
  } catch {
    return [];
  }
}

// ─── Module exports ────────────────────────────────────────────────────────
module.exports = {
  getStreams,
  getTMDBInfo,
  setTransport,
  peekPendingQualities,
  searchMoviesdrive,
  getDownloadLinks,
  getFromAcToken,
  searchHubcloud,
  resolveFileUrl,
  resolvePixelToDirect,
  MAIN_URL,
  // Task 338: exported for the offline fixture battery (task338_fixtures.mjs)
  fetchRedirectChain,
  familyOriginFromLocation,
  // Task 343 fixtures seam (additive — the scraper API above is preserved
  // byte-for-byte): internal rungs/helpers for offline fixture verification.
  _internals: {
    fetchText,
    fetchViaFetcher,
    headOk,
    rangeOk,
    probeGpdl,
    resolveGpdlTarget,
    isGoogleusercontentUrl,
    isWorkersDevUrl,
    isPixeldrainUrl,
    isFamilyPermalink,
    hubcloudBaseFromUrl,
    _pdAliveCache,
  },
};

// ─── CLI ────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.log('MoviesDrive Direct Stream Extractor v3 (4K playable, got-scraping)');
    console.log('Usage: node moviesdrive.js <tmdbId> <movie|tv> [season] [episode]');
    process.exit(1);
  }
  const tmdbId = args[0];
  const type = args[1] || 'movie';
  const season = args[2] || null;
  const episode = args[3] || null;
  getStreams(tmdbId, type, season, episode)
    .then(s => {
      console.log('\n=== Final playable streams (sorted by quality) ===');
      if (s.length === 0) {
        console.log('No streams found.');
      } else {
        s.forEach((x, i) => {
          console.log(`${i+1}. ${x.name}`);
          console.log(`   URL: ${x.url.slice(0, 150)}${x.url.length > 150 ? '...' : ''}`);
          console.log(`   Title: ${x.title.slice(0, 100)}`);
        });
        console.log(`\nTotal: ${s.length} playable stream(s)`);
      }
    })
    .catch(e => console.error('FATAL: ' + e.stack));
}
