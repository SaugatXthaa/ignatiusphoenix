// src/nuvio/animesalt.cjs
// animesalt.cx — anime/toon movies + series via the Torofilm player stack
// (Task 446, user: "add this new source make it work and return direct
// playable streams upto 4k streams if available with enriched metadata with
// subtitles and multiple audio languages, it has more than 4 audio languages,
// make it return all servers and providers … Only add if it works … Do
// verify in production as well").
//
// UPSTREAM VERIFIED LIVE BEFORE THE CODE LANDED (2026-11-03, datacenter
// sandbox, plain curl AND got-scraping — scripts/task446_animesalt_breadth.mjs):
//
//   CATALOG (WordPress + torofilm theme):
//     - search  GET /?s=<query>  → <article> cards: h2.entry-title text +
//       a.lnk-blk href = /movies/<slug>/ or /series/<slug>/ (TMDB posters on
//       the cards, no years in the grid — scoring is title-based)
//     - movie   GET /movies/<slug>/
//     - series  GET /series/<slug>/  → episode links /episode/<slug>-<S>x<E>/
//       (TMDB-style numbering: demon-slayer-1x1, spy-x-family-2x1,
//       one-piece-21x1155) + torofilm season selector (data-post +
//       data-season); GET /wp-admin/admin-ajax.php?action=action_select_
//       season&season=<S>&post=<postId> returns the FULL season list
//       (One Piece S1 → 61 links measured; long-show pages list only the
//       tail seasons inline — the ajax is the completeness rung)
//     - episode pages carry the same player stack as movies
//
//   SERVERS per movie/episode page (both measured):
//     1. ravok.buzz/video/<32-hex> iframe — WORKING multi-audio HLS server
//     2. plyr/player.php?data=<b64> blob — per-language abyssplayer.com
//        embeds (Hindi/Tamil/Telugu/English/Japanese — the site's ">4 audio
//        languages" face). MEASURED DEAD UPSTREAM: abyssplayer's
//        storage.googleapis.com bucket answers
//        UserProjectAccountProblem ("billing account … disabled") for every
//        slug tried, IP-independent → per the owner's "only add if it
//        works", abyss embeds are recorded and SKIPPED, ravok ships.
//
//   RAVOK CHAIN (pure HTTP, no browser):
//     1. GET https://ravok.buzz/video/<hash>  (Referer: https://animesalt.cx/)
//        → sets a fireplayer_player session cookie
//     2. POST https://ravok.buzz/player/index.php?data=<hash>&do=getVideo
//        headers: cookie + X-Requested-With: XMLHttpRequest +
//        Referer: https://animesalt.cx/   body: hash=<hash>&r=<referer>
//        (without the XHR header the route answers the HTML shell — measured)
//        → JSON { hls:true, videoSource: ".../cdn/hls/<id>/master.m3u8?md5=…&expires=…" }
//        (nginx-secure_link-style signed URL, fresh issue per call)
//     3. GET videoSource → master.m3u8 carrying an AUDIO group (measured:
//        JJK-0 = Japanese/English/Telugu/Tamil/Hindi; DS S1E1 = English/
//        Japanese/Hindi; Ben-10 = English/Hindi) + a full video ladder
//        240p/360p/480p/720p/1080p. No 2160p measured on any title → this
//        source never claims 4K; the label derives from the ladder itself
//        (2160p would map to 4K if a master ever lists it).
//     4. Signed URL playback is BARE — no cookie, no Referer (measured 200
//        for all three header variants); expires measured ≈ now+7200s on a
//        fresh issue. Cross-IP binding could NOT be excluded from the
//        sandbox (public proxies refused the fetch) — the post-deploy
//        production /debug/source probe is the honest verification step.
//     5. The ravok embed page carries
//        var playerjsSubtitle = "[English]https://as-cdn27.top/p/….jpg, …"
//        — measured: those .jpg URLs are actually SRT files (the site's
//        extension cloaking; content `1\n00:01:00,090 --> 00:01:02,050…`).
//        They ship as card subtitles [{id,url,lang}] and StreamResolver's
//        sanitizer converts them for the player (Task-201 relay rule).
//
//   CACHE POSTURE: the PAGE-level mapping (post slug → ravok hash + captions)
//   caches 30min; the SIGNED m3u8 result caches only 90s (dedupe within one
//   sweep) — every stream request past that resolves a fresh signature, so a
//   playback never rides a stale window.

'use strict';

const { httpGet } = require('./got_scraping_helper.cjs');
const { guardedProbeFetch, assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');

const SITE_BASE = 'https://animesalt.cx';
const SITE_REFERER = 'https://animesalt.cx/';
const RAVOK_BASE = 'https://ravok.buzz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;

// got-scraping loader (Chrome TLS fingerprint — repo convention)
let _gs = null;
async function getGs() {
  if (_gs !== null) return _gs;
  try { _gs = (await import('got-scraping')).gotScraping; }
  catch { _gs = false; }
  return _gs;
}

function collectSetCookie(res) {
  const raw = res && res.headers && res.headers['set-cookie'];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}

// Generic transport with the Task-390 egress policy (tenies pattern, extended
// with method/body + set-cookie capture for the ravok session).
async function fetchWithPolicy(url, { method = 'GET', body = undefined, headers = {}, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const gs = await getGs();
  if (gs) {
    assertPublicProbeEntry(url);
    const res = await gs(url, {
      method,
      body,
      headers,
      timeout: { request: timeout },
      throwHttpErrors: false,
      followRedirect: true,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    assertPublicFinalHopUrl(res && res.url);
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : String(res.body || ''), headers: res.headers || {} };
  }
  const r = await guardedProbeFetch(url, { method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
  return { status: r.status, body: await r.text(), headers: Object.fromEntries(r.headers?.entries?.() || []) };
}

// ── title normalization + scoring (toonworld4all pattern, measured sane) ────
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

function scoreSearchResult(resultTitle, targetTitle, isSeriesQuery) {
  const normalizedTarget = normalizeTitle(targetTitle);
  const normalizedResult = normalizeTitle(resultTitle);
  const targetWords = normalizedTarget.split(' ').filter(Boolean);
  const matchedWords = targetWords.filter((w) => normalizedResult.indexOf(w) !== -1);
  if (targetWords.length > 0 && matchedWords.length === 0) return -1;

  let score = targetWords.length > 0 ? matchedWords.length / targetWords.length : 0;
  if (normalizedResult.indexOf(normalizedTarget) === 0) score += 0.35;
  else if (normalizedResult.indexOf(normalizedTarget) !== -1) score += 0.15;

  // Tightness: "One Piece" must beat "One Piece Live Action" on a "One Piece"
  // query (measured tie at 1.45 — insertion order decided, wrong winner).
  // Every extra result word costs 0.15 (capped) so the tightest title wins.
  const resultWords = normalizedResult.split(' ').filter(Boolean).length;
  const extra = resultWords - targetWords.length;
  if (extra > 0) score -= Math.min(extra * 0.15, 0.45);

  // Task 622 (measured 2026-11-25): token-swap guard — a multi-token target
  // whose words ALL match but NOT as a contiguous string ("Breaking Bad" vs
  // "The Bad Guys: Breaking In" — the live search returns exactly this wrong
  // card as the only hit, coverage 1.0 → 0.8 after the extra-word cap → gate
  // PASS → wrong-title resolve crawl; the real show is absent from the site)
  // must refuse like the moviesdrive_v2 law ("better zero streams than a
  // wrong-title file"). When the target is ≥2 tokens and the result is
  // neither a substring of it nor contains it, cap so that even with the
  // caller's +0.1 class bonus the sum stays under the 0.35 gate (0.2 + 0.1
  // = 0.3 REFUSE). Measured sim (task622_lane3_matcher_sim.mjs, real module):
  // wrong pair 0.80 → REFUSE; every good pair unchanged (exact 1.45,
  // superstring 1.15, substring-contains 0.50-0.60 classes all keep scores).
  if (targetWords.length >= 2
    && normalizedResult.indexOf(normalizedTarget) === -1
    && normalizedTarget.indexOf(normalizedResult) === -1) {
    score = Math.min(score, 0.2);
  }

  return score;
}

// Class agreement: a movie query should not win a /series/ card and vice
// versa (animesalt titles repeat across both grids — measured). Bonus applied
// by the caller over the candidate URL; scoring itself stays title-based.
function scoreClassBonus(url, isSeries) {
  const u = String(url || '');
  if (isSeries && u.includes('/series/')) return 0.1;
  if (!isSeries && u.includes('/movies/')) return 0.1;
  return 0;
}

// ── search ───────────────────────────────────────────────────────────────────
// animesalt article cards: <article class="post dfx fcl movies|series"> …
// <h2 class="entry-title">TITLE</h2> … <a href="URL" class="lnk-blk"></a>.
// The h2 carries NO <a> — the link is the trailing lnk-blk anchor (measured).
function parseSearchResults(html) {
  const out = [];
  const articleRe = /<article[\s\S]*?<\/article>/g;
  let m;
  while ((m = articleRe.exec(String(html || ''))) !== null) {
    const block = m[0];
    const urlMatch = block.match(/<a[^>]+href="(https:\/\/animesalt\.cx\/(?:movies|series)\/[^"#?]+)"/)
      || block.match(/href="(\/(?:movies|series)\/[^"#?]+)"/);
    if (!urlMatch) continue;
    const href = urlMatch[1];
    const titleMatch = block.match(/<h2[^>]*class="entry-title"[^>]*>([\s\S]*?)<\/h2>/)
      || block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '')
      .replace(/&#8217;|&#8216;/g, "'").replace(/&#038;|&amp;/g, '&').replace(/&#[0-9]+;/g, '').trim() : '';
    if (!href || !title) continue;
    const url = href.startsWith('http') ? href : SITE_BASE + href;
    out.push({ url, title });
  }
  return out;
}

async function searchPosts(query, isSeries) {
  let html;
  try {
    html = await httpGet(SITE_BASE + '/?s=' + encodeURIComponent(query), {
      headers: { 'User-Agent': UA, 'Referer': SITE_REFERER, 'Accept': 'text/html,*/*' },
    });
  } catch {
    return [];
  }
  if (!html || html.length < 500) return [];
  const candidates = [];
  for (const c of parseSearchResults(html)) {
    const s = scoreSearchResult(c.title, query, isSeries) + scoreClassBonus(c.url, isSeries);
    if (s >= 0.35) candidates.push({ ...c, score: s });
  }
  return candidates;
}

// Search-relaxation ladder (measured: the WP search is a strict AND — the
// full TMDB title "Demon Slayer: Kimetsu no Yaiba" matches only the movie
// post while the /series/demon-slayer/ card answers to the shorter
// "Demon Slayer" query). Each rung re-searches until class-matched
// candidates exist; the exact full title always runs first.
function queryLadder(title) {
  const full = String(title || '').trim();
  const out = [];
  const push = (q) => { const t = String(q || '').trim(); if (t && !out.includes(t)) out.push(t); };
  push(full);
  push(full.split(':')[0]);
  push(full.replace(/\s*[(\[][^)\]]*[)\]]/g, '')); // strip parenthesized/bracketed qualifiers
  const words = full.split(/\s+/).filter(Boolean);
  if (words.length > 3) push(words.slice(0, 3).join(' '));
  if (words.length > 2) push(words.slice(0, 2).join(' '));
  return out;
}

// ── page → servers ───────────────────────────────────────────────────────────
function extractServers(pageHtml) {
  const out = { ravok: [], abyss: [], megaplay: [] };
  for (const m of String(pageHtml || '').matchAll(/ravok\.buzz\/video\/([0-9a-f]{32})/g)) {
    if (!out.ravok.includes(m[1])) out.ravok.push(m[1]);
  }
  // megaplay.buzz/stream/s-N/{id}/{sub|dub} — the site's third server family
  // (measured on recent One Piece episodes; resolved downstream by the
  // registry's own Megaplay extractor — same contract as the Anikoto source).
  for (const m of String(pageHtml || '').matchAll(/megaplay\.buzz\/stream\/[a-z0-9-]+\/[A-Za-z0-9_-]+\/(?:sub|dub)/g)) {
    const u = `https://${m[0]}`;
    if (!out.megaplay.includes(u)) out.megaplay.push(u);
  }
  const blob = /plyr\/player\.php\?data=([^"']+)/.exec(String(pageHtml || ''));
  if (blob) {
    try {
      const dec = Buffer.from(decodeURIComponent(blob[1]), 'base64').toString('utf8');
      for (const em of dec.matchAll(/"language":"([^"]+)","link":"([^"]+)"/g)) {
        out.abyss.push({ lang: em[1], link: em[2] });
      }
    } catch { /* malformed blob — abyss stays empty, ravok independent */ }
  }
  return out;
}

// ── series episode resolution ────────────────────────────────────────────────
function episodeLinksIn(html) {
  const out = new Map(); // "s x e" → absolute url
  for (const m of String(html || '').matchAll(/href="(https:\/\/animesalt\.cx\/episode\/[a-z0-9-]+-(\d+)x(\d+)\/?)"/g)) {
    const key = `${m[2]}x${m[3]}`;
    if (!out.has(key)) out.set(key, m[1]);
  }
  return out;
}

function seasonPostIdIn(html) {
  // The torofilm season selector carries data-post="<id>" (measured on
  // one-piece: post=294). Pick the selector's own id — the first
  // data-season-bearing element's data-post.
  const sel = /data-season="?\d+"?[^>]*data-post="(\d+)"|data-post="(\d+)"[^>]*data-season="?\d+"?/.exec(String(html || ''));
  if (sel) return sel[1] || sel[2];
  const anyPost = /data-post="(\d+)"/.exec(String(html || ''));
  return anyPost ? anyPost[1] : null;
}

// Season-list cache: neighbor scans + the completeness rung both hit the
// same admin-ajax endpoint per season — a binge over one arc (Egghead) must
// not re-fetch the list for every episode. Same 30min page TTL posture.
const _seasonListCache = new Map(); // `${postId}:${season}` → Map (SxE → url)

async function seasonList(postId, season, referer) {
  const ck = `${postId}:${season}`;
  const hit = cacheGet(_seasonListCache, ck, PAGE_TTL_MS);
  if (hit) return hit;
  const ajaxUrl = `${SITE_BASE}/wp-admin/admin-ajax.php?action=action_select_season&season=${encodeURIComponent(String(season))}&post=${encodeURIComponent(postId)}`;
  const html = await httpGet(ajaxUrl, { headers: { 'User-Agent': UA, 'Referer': referer, 'Accept': 'text/html,*/*' } });
  const links = episodeLinksIn(html);
  if (links.size) cacheSet(_seasonListCache, ck, links);
  return links;
}

async function resolveEpisodeUrl(seriesUrl, season, episode) {
  const key = `${season}x${episode}`;
  let html;
  try {
    html = await httpGet(seriesUrl, { headers: { 'User-Agent': UA, 'Referer': SITE_REFERER, 'Accept': 'text/html,*/*' } });
  } catch {
    return null;
  }
  if (!html) return null;
  const links = episodeLinksIn(html);
  if (links.has(key)) return links.get(key);

  // Completeness rung: torofilm season ajax (measured One Piece S1 → 61 links
  // while the series page lists only the tail seasons inline).
  const postId = seasonPostIdIn(html);
  if (postId) {
    try {
      const more = await seasonList(postId, season, seriesUrl);
      if (more.has(key)) return more.get(key);
    } catch { /* fall through to the neighbor rung */ }

    // Absolute-episode neighbor rung (Task 447, measured One Piece drift):
    // long-running anime where the SITE's season boundaries shifted vs TMDB's
    // (site S20 = TMDB S21 Wano 892–1088, site S21 = TMDB S22 Egghead
    // 1089–1155 — the site merged an arc; episode numbers stay ABSOLUTE
    // inside every arc season on both sides). When the exact SxE slug misses,
    // scan ADJACENT seasons' ajax lists for a slug carrying the SAME episode
    // number. Guards: E ≥ 100 (no relative-numbered season reaches 100 —
    // kills the every-season-has-an-episode-1 false-match class), offsets
    // bounded to ±2, and exactly ONE neighbor may carry E (0 or ≥2 ⇒ honest
    // zero — an ambiguous absolute number is never guessed).
    if (episode >= 100) {
      const found = [];
      for (const off of [-1, 1, -2, 2]) {
        const ns = season + off;
        if (ns < 1) continue;
        try {
          const nl = await seasonList(postId, ns, seriesUrl);
          const hit = nl.get(`${ns}x${episode}`);
          if (hit) found.push(hit);
        } catch { /* neighbor season may not exist — honest */ }
      }
      if (found.length === 1) return found[0];
    }
  }

  // Last rung: torofilm episode posts follow /episode/<series-slug>-<S>x<E>/
  // (verified demon-slayer-1x1, spy-x-family-2x1; a missing episode 404s —
  // honest zero, never guessed).
  const slugMatch = /\/series\/([a-z0-9-]+)\/?$/.exec(seriesUrl);
  if (slugMatch) {
    const guess = `${SITE_BASE}/episode/${slugMatch[1]}-${season}x${episode}/`;
    try {
      const probe = await fetchWithPolicy(guess, { headers: { 'User-Agent': UA, 'Referer': seriesUrl, 'Accept': 'text/html,*/*' } });
      if (probe.status === 200 && extractServers(probe.body).ravok.length) return guess;
    } catch { /* honest zero */ }
  }
  return null;
}

// ── ravok chain ──────────────────────────────────────────────────────────────
const SUB_LANG_CODE = {
  english: 'eng', hindi: 'hin', tamil: 'tam', telugu: 'tel', japanese: 'jpn',
  bengali: 'ben', malayalam: 'mal', marathi: 'mar', kannada: 'kan', korean: 'kor',
};
function subLangCode(label) {
  const t = String(label || '').trim().toLowerCase();
  if (!t) return 'eng';
  if (SUB_LANG_CODE[t]) return SUB_LANG_CODE[t];
  if (/^[a-z]{2,3}$/.test(t)) return t;
  return t.slice(0, 3); // honest passthrough — never a guessed language
}

function parseCaptions(embedHtml) {
  const m = /var playerjsSubtitle = "([^"]*)"/.exec(String(embedHtml || ''));
  if (!m) return [];
  const out = [];
  const seen = new Set();
  for (const part of m[1].split(',')) {
    const pm = /\[([^\]]+)\](https?:\/\/[^\s,\"]+)/.exec(part.trim());
    if (!pm) continue;
    const url = pm[2].trim();
    if (seen.has(url)) continue;
    seen.add(url);
    const code = subLangCode(pm[1]);
    out.push({ id: `ravok-${code}-${out.length}`, url, lang: code, _label: pm[1] });
  }
  return out;
}

function parseMasterM3u8(body) {
  const audio = [];
  const seenAudio = new Set();
  for (const m of String(body || '').matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*/g)) {
    const line = m[0];
    const name = /NAME="([^"]+)"/.exec(line);
    const lang = /LANGUAGE="([^"]+)"/.exec(line);
    const label = name ? name[1] : (lang ? lang[1] : null);
    if (!label) continue;
    const k = `${label}|${lang ? lang[1] : ''}`;
    if (seenAudio.has(k)) continue;
    seenAudio.add(k);
    audio.push(label);
  }
  const qualities = [];
  for (const m of String(body || '').matchAll(/#EXT-X-STREAM-INF:[^\n]*/g)) {
    const line = m[0];
    const name = /NAME="([^"]+)"/.exec(line);
    const res = /RESOLUTION=(\d+)x(\d+)/.exec(line);
    qualities.push({ name: name ? name[1] : null, w: res ? parseInt(res[1], 10) : 0, h: res ? parseInt(res[2], 10) : 0 });
  }
  return { audio, qualities };
}

function qualityLabel(qualities) {
  if (!qualities || !qualities.length) return 'Auto';
  // Highest NAME that parses as NNNp wins; 2160p → 4K (measured ladder only —
  // no invented tiers).
  let best = null;
  for (const q of qualities) {
    const pm = /^(\d{3,4})p$/i.exec(String(q.name || ''));
    if (!pm) continue;
    const n = parseInt(pm[1], 10);
    if (!best || n > best.n) best = { n, label: pm[0].toLowerCase() };
  }
  if (!best) return 'Auto';
  if (best.n >= 2160) return '4K';
  return best.label;
}

async function ravokResolveOnce(hash, { log = () => {} } = {}) {
  const jar = [];
  const addCookies = (res) => {
    for (const c of collectSetCookie(res)) {
      const mm = /^([^=]+)=([^;]*)/.exec(c);
      if (mm) {
        const pair = `${mm[1]}=${mm[2]}`;
        if (!jar.includes(pair)) jar.push(pair);
      }
    }
  };

  // 1. embed page (session cookie) + caption SRTs (measured .jpg→SRT cloaking)
  let embedBody = '';
  try {
    const embed = await fetchWithPolicy(`${RAVOK_BASE}/video/${hash}`, {
      headers: { 'User-Agent': UA, 'Referer': SITE_REFERER, 'Accept': 'text/html,*/*' },
    });
    addCookies(embed);
    embedBody = embed.status === 200 ? embed.body : '';
  } catch (e) {
    log(`embed fetch failed (${String(e?.message || e).slice(0, 60)}) — cookie-less getVideo continues`);
  }

  // 2. signed getVideo (cookie + XHR header — measured: no XHR → HTML shell)
  let videoSource = null;
  try {
    const api = await fetchWithPolicy(`${RAVOK_BASE}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Referer': SITE_REFERER,
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        ...(jar.length ? { Cookie: jar.join('; ') } : {}),
      },
      body: `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(SITE_REFERER)}`,
    });
    if (api.status !== 200) {
      log(`getVideo HTTP ${api.status}`);
    } else {
      try {
        const data = JSON.parse(api.body);
        if (data && typeof data.videoSource === 'string' && data.videoSource.startsWith('http')) videoSource = data.videoSource;
        else log(`getVideo JSON without videoSource (keys: ${Object.keys(data).slice(0, 5).join(',')})`);
      } catch { log(`getVideo non-JSON (${api.body.length}b — the HTML-shell class)`); }
    }
  } catch (e) {
    log(`getVideo transport fail: ${String(e?.message || e).slice(0, 60)}`);
  }
  if (!videoSource) return null;

  // 3. master.m3u8 parse (works bare — measured 200 with no cookie/referer)
  let masterBody = '';
  try {
    const m3 = await fetchWithPolicy(videoSource, { headers: { 'User-Agent': UA } });
    if (m3.status !== 200) { log(`master.m3u8 HTTP ${m3.status}`); return null; }
    masterBody = m3.body;
  } catch (e) {
    log(`master transport fail: ${String(e?.message || e).slice(0, 60)}`);
    return null;
  }
  const parsed = parseMasterM3u8(masterBody);
  if (!parsed.qualities.length) { log('master.m3u8 has no video variants'); return null; }

  return {
    url: videoSource,
    quality: qualityLabel(parsed.qualities),
    audioTracks: parsed.audio,
    captions: parseCaptions(embedBody),
  };
}

// Measured transient class: the chain answered non-JSON/403 three sweeps in
// a row, then succeeded unchanged minutes later (2026-11-03 local sweeps vs
// the same hash's manual run) — ravok flaps under burst. Two attempts with a
// short backoff keep a flap from erasing a whole round.
async function ravokResolve(hash) {
  const attempts = 2;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 600));
    const logs = [];
    const r = await ravokResolveOnce(hash, { log: (m) => logs.push(m) });
    if (r) return r;
    console.log(`[animesalt] ravok chain attempt ${i + 1}/${attempts} failed for ${hash}: ${logs.join(' | ') || 'no detail'}`);
  }
  return null;
}

// ── caches (memory only, repo convention) ────────────────────────────────────
const PAGE_TTL_MS = 30 * 60 * 1000;
const SIGN_TTL_MS = 90 * 1000;
const _pageCache = new Map(); // page url → { ravok, at }
const _signCache = new Map(); // ravok hash → { stream, at }
// _seasonListCache lives above resolveEpisodeUrl (used by both rungs) —
// exported below alongside the others for the unit suite.

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) { map.delete(key); return null; }
  return hit.value;
}
function cacheSet(map, key, value) {
  if (map.size > 256) map.clear();
  map.set(key, { value, at: Date.now() });
}

async function pageServers(pageUrl) {
  const hit = cacheGet(_pageCache, pageUrl, PAGE_TTL_MS);
  if (hit) return hit;
  const html = await httpGet(pageUrl, { headers: { 'User-Agent': UA, 'Referer': SITE_REFERER, 'Accept': 'text/html,*/*' } });
  const srv = extractServers(html);
  if (!srv.ravok.length && !srv.megaplay.length) return srv; // don't cache honest zeros — the site may add the title any minute
  cacheSet(_pageCache, pageUrl, srv);
  return srv;
}

// ── public API ───────────────────────────────────────────────────────────────
async function getStreams({ mediaType, season, episode, title, year } = {}) {
  const isSeries = mediaType === 'series' || (season !== undefined && season !== null);
  const s = Math.max(1, parseInt(season, 10) || 1);
  const e = Math.max(1, parseInt(episode, 10) || 1);
  const query = String(title || '').trim();
  if (!query) return [];

  // Search-relaxation ladder: full title first, then colon-stripped,
  // qualifier-stripped, word-prefix rungs — stop at the first rung with
  // class-matched candidates.
  let candidates = [];
  const cls = isSeries ? '/series/' : '/movies/';
  for (const q of queryLadder(query)) {
    candidates = await searchPosts(q, isSeries);
    if (candidates.some((c) => c.url.includes(cls))) break;
  }
  if (!candidates.length) {
    console.log(`[animesalt] no search hits for "${query}" (honest zero)`);
    return [];
  }
  candidates.sort((a, b) => b.score - a.score);

  // Class gate: a series request NEVER rides a /movies/ page and vice versa
  // (measured: the site lists an "Attack on Titan" MOVIE-class grid card
  // whose link is /series/attack-on-titan/ — the URL is the truth, and a
  // class-mismatched page resolves wrong content class).
  const pool = candidates.filter((c) => c.url.includes(cls)).sort((a, b) => b.score - a.score).slice(0, 3);
  if (!pool.length) {
    console.log(`[animesalt] "${query}": no ${isSeries ? 'series' : 'movie'}-class candidate (honest zero)`);
    return [];
  }

  let pageUrl = null;
  if (isSeries) {
    for (const c of pool) {
      const epUrl = await resolveEpisodeUrl(c.url, s, e);
      if (epUrl) { pageUrl = epUrl; break; }
    }
    if (!pageUrl) {
      console.log(`[animesalt] ${pool.map((c) => c.url).join(', ')}: no ${s}x${e} episode page (honest zero)`);
      return [];
    }
  } else {
    pageUrl = pool[0].url;
  }
  void year;

  const srv = await pageServers(pageUrl);

  // Megaplay rows (Task 447, owner: "make it return all servers and
  // providers"): the page's megaplay embeds ship for the registry's own
  // Megaplay extractor (Anikoto contract) ALONGSIDE ravok — measured One
  // Piece Egghead pages carry BOTH families, and the fallback-only posture
  // silently dropped a working server whenever ravok answered. Sub + dub
  // rows keep their own labels; abyss stays skipped (dead upstream).
  const megaplayRows = srv.megaplay.slice(0, 2).map((u) => ({
    url: u,
    quality: 'Auto',
    name: 'AnimeSalt',
    _label: /\/dub$/.test(u) ? 'Megaplay Dub' : 'Megaplay Sub',
  }));

  if (srv.ravok.length) {
    const stream = cacheGet(_signCache, srv.ravok[0], SIGN_TTL_MS);
    if (stream) return [stream, ...megaplayRows];
    const resolved = await ravokResolve(srv.ravok[0]);
    if (!resolved) {
      // ravok flapped/f died — megaplay rows are the honest remaining
      // servers (previously a hard zero even when the page listed them).
      if (megaplayRows.length) return megaplayRows;
      console.log(`[animesalt] ravok chain failed for ${srv.ravok[0]} (honest zero)`);
      return [];
    }
    const result = {
      url: resolved.url,
      quality: resolved.quality,
      name: 'AnimeSalt',
      audioTracks: resolved.audioTracks,
      subtitles: resolved.captions.map((c) => ({ id: c.id, url: c.url, lang: c.lang })),
      _abyssSkipped: srv.abyss.map((a) => a.lang),
    };
    cacheSet(_signCache, srv.ravok[0], result);
    return [result, ...megaplayRows];
  }

  if (srv.megaplay.length) return megaplayRows;
  console.log(`[animesalt] ${pageUrl}: no playable server (honest zero)`);
  return [];
}

module.exports = {
  getStreams,
  parseSearchResults,
  scoreSearchResult,
  scoreClassBonus,
  extractServers,
  episodeLinksIn,
  seasonPostIdIn,
  parseCaptions,
  parseMasterM3u8,
  qualityLabel,
  subLangCode,
  resolveEpisodeUrl,
  ravokResolve,
  caches: { _pageCache, _signCache, _seasonListCache },
  seasonList,
};
