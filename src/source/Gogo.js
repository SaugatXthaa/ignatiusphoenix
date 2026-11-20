// src/source/Gogo.js
// gogoanime.by — WordPress (dramastream theme) anime aggregator.
//
// Task 223 RE (scripts/task223_gogo_*.mjs, all measured live): the
// "ajax-encrypted server lists" that blocked earlier waves never existed as
// an ajax surface — the site ships each episode's servers as player-type-link
// rows whose data-src URLs carry a base64-of-encrypted blob, and then
// DECRYPTS THEM SERVER-SIDE on its own player page. Three transparent hops:
//
//   1. Episode page  /{prefix}-episode-{n}-english-{subbed|dubbed}/
//      rows: <li class="player-type-link" data-src="https://gogoanime.by/
//            player/?source=embed&url=<enc>">{Mega|Streamwish|Doodstream|
//            Vidhide|SD|HD}</li>   (lineup rotates per episode — skip hosts
//            we can't extract)
//   2. {playerUrl} → server-rendered page with the REAL embed iframe:
//      a. megavid.buzz/mal/{malId}/{ep}/{audio}  ("Embed Only" host — 403
//         "Embed Only" unless Sec-Fetch-Dest: iframe; page payload JSON has
//         sourceUrl:"/mal/…/source" → JSON {source, tracks, provider})
//         source = cdnx.aniwatchtv.site master (#EXTM3U + RESOLUTION — real
//         height parseable; segments 200; NO referer gate on master/segments)
//         tracks = multi-language VTTs on hls.dramahot.top — 403 headerless,
//         200 with their own origin as Referer → /subfix wrap (self-origin)
//         provider = upstream server label (zuna/yuki/…) surfaced in metadata
//      b. megaplay.su/embed.php?sid={b64} → JWPlayer setup({file:
//         megaplay.su/uploads/hls/{sid}/index.m3u8}) — media playlist (no
//         RESOLUTION → quality 'HD' from the site's own label), no subs,
//         no referer gate
//   3. Primary = Mega family. SECONDARY rows (Task 224): Streamwish-family
//      iframes run a per-session JS challenge (Loading… page → replace URL
//      with ch=1&js=JWT&sid → cookie) and the direct MP4 Doodstream embeds go
//      through the DoodStream extractor's mirror rotation; both are
//      ship-time-validated and honestly zero when the upstream rejects the
//      egress (measured: sandbox egress lands on the ww547.awish.pro parking
//      page; dood E1 video was "Video not found" upstream).
//
// Title → series (Task 224 rewrite, scripts/task224_gogo_*.mjs): the site's
// `/?s={q}` search mixes REAL results (only `<article class="bs">` blocks)
// with a trending/recent widget that polluted the old raw-regex matcher —
// that widget put `demon-slayer-…-hashira-training-arc` into EVERY query,
// which mapped Demon Slayer S1-S4 all to the Hashira arc. Architecture:
//   A. name chain search (TMDB name → original_name → alternative_titles,
//      latin-only aliases; gogo titles are romaji: Frieren/MHA/AoT all need
//      the alias rung) → article-scoped containment (slug OR display title)
//   B. season-aware scoring on the normalized slug+title: arc names from the
//      TMDB season name ("Entertainment District Arc" → -entertainment-
//      district-arc), ordinal markers for ANY n (-2nd-season, -season-2,
//      -2nd-season-online — all measured real), wrong-season penalty, S1
//      bare-preference, shortest-slug tiebreak
//   C. derived slug ladder probed directly on /series/{slug}/ with redirect
//      follow (measured: existing-but-renamed slugs 301 to their canonical —
//      spy-x-family → spy-x-family-season-3 — while missing ones 301 to the
//      homepage; the site's own redirect does the disambiguation)
// Episode prefix comes from a majority vote over the series page's OWN
// episode links (≠ series slug; sidebar rows carry other shows — measured:
// series `sousou-no-frieren-online` → prefix `sousou-no-frieren`).
// Dub: same prefix with `-english-dubbed/`; rows resolve identically.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
import { buildStreamResults } from './nuvioHelpers.js';
import { encodeDl } from '../utils/playtimeResolve.js'; // Task 360: blogger cards /dl-wrap (session-bound googlevideo tokens)
import { DoodStream } from '../extractor/DoodStream.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
// Task 390 (audit-cf-run1: got-tier Gogo.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, guardedProbeFetch } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://gogoanime.by';
const TIMEOUT_MS = 20000;
// megavid.buzz rejects any request that doesn't look like an iframe load
// (measured: 403 "Embed Only" with referer/origin alone; 200 with the
// Sec-Fetch iframe context). got-scraping doesn't send Sec-Fetch by default.
const IFRAME_CONTEXT = {
  'Sec-Fetch-Dest': 'iframe',
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Fetch-Mode': 'navigate',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};
// Streamwish-family embed hosts seen on gogo rows (awish measured; others are
// the same platform's rotation). The challenge chain is per-host identical.
const WISH_HOST_RE = /(^|\.)(awish\.pro|streamwish\.[a-z]{2,3}(\.[a-z]{2,3})?|wishfast\.[a-z]{2,3}|swish[-a-z]{0,8}\.(pro|com|to)|filelions\.[a-z]{2,4}|likewise\.[a-z]{2,4})$/i;
const DOOD_HOST_RE = /dood|do[0-9]go|doood|dooood|ds2play|ds2video|dsvplay|d0o0d|do0od|d0000d|d000d|myvidplay|vidply|all3do|doply|vide0|vvide0|d-s|playmogo/i;

const decodeEntities = (s) => String(s || '')
  .replace(/&amp;/g, '&')
  .replace(/&#0?38;/g, '&')
  .replace(/&#8211;|&ndash;/g, '-');

async function fetchText(url, headers, { jarCookies } = {}) {
  const { gotScraping } = await import('got-scraping');
  // Task 225: HTTP/1.1 forced + one GOAWAY retry. Evidence (live): a
  // long-lived process poisoned got's cached h2 session with gogoanime.by —
  // one transient GOAWAY and EVERY later request died with
  // ERR_HTTP2_GOAWAY_SESSION on the same session (measured: the addon probe
  // 0 cards on all 6 candidates while a fresh process fetched the identical
  // URL 200/364KB). h1 has no shared session to poison; the retry covers the
  // fresh-connection transient class too.
  const runOnce = async () => {
    const hs = { 'User-Agent': UA, ...(headers || {}) };
    if (jarCookies) hs.Cookie = jarCookies;
    const r = await gotScraping({
      url,
      http2: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: hs,
      throwHttpErrors: false,
      timeout: { request: TIMEOUT_MS },
      followRedirect: false,
    });
    return r;
  };
  try {
    assertPublicProbeEntry(url); // refusal → null → fetch-fail (every caller's honest skip)
    let r;
    try {
      r = await runOnce();
    } catch (e1) {
      const code = String(e1?.code || '');
      if (!/GOAWAY|SESSION|ECONNRESET|EPIPE|UND_ERR/i.test(code)) throw e1;
      console.log(`[gogoanime] transport ${code} — retrying on a fresh connection`);
      r = await runOnce();
    }
    assertPublicFinalHopUrl(r && r.url); // followRedirect is manual — res.url is the validated request URL
    const setc = r.headers['set-cookie'];
    const newCookies = Array.isArray(setc)
      ? setc.map((c) => String(c).split(';')[0]) : (setc ? [String(setc).split(';')[0]] : []);
    return { status: r.statusCode, body: r.statusCode === 200 ? String(r.body || '') : null, location: r.headers.location || null, cookies: newCookies };
  } catch (e) {
    console.log(`[gogoanime] fetch ERR ${e?.code || e?.message} ${String(url).slice(0, 90)}`);
    return null;
  }
}

async function fetchTextFollow(url, headers) {
  const first = await fetchText(url, headers);
  if (!first) return null;
  if (first.status === 200) return { body: first.body, finalUrl: url, cookies: first.cookies };
  if (first.status >= 300 && first.status < 400 && first.location) {
    const second = await fetchText(new URL(first.location, url).href, headers);
    if (second && second.status === 200) return { body: second.body, finalUrl: new URL(first.location, url).href, cookies: second.cookies };
    console.log(`[gogoanime] follow ${first.status} → ${String(first.location).slice(0, 70)} → ${second ? second.status : 'ERR'}`);
  } else {
    console.log(`[gogoanime] fetchTextFollow ${first.status} ${String(url).slice(0, 80)}`);
  }
  return null;
}

// ── title → series (24h hit / 10min miss cache, CineLite precedent) ─────────
const SLUG_CACHE_TTL_HIT = 24 * 60 * 60 * 1000;
const SLUG_CACHE_TTL_MISS = 10 * 60 * 1000;
const slugCache = new Map(); // `${name}|${season}` → { hit, candidates, ts }
// r19 audit fix: TTL-on-read but never evicted — cap on set (Task-189 doctrine).
const SLUG_CACHE_MAX = 600;

const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const dashed = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function ordinalWord(n) {
  const v = Math.abs(Number(n) % 100);
  if (v >= 11 && v <= 13) return `${n}th`;
  const suf = { 1: 'st', 2: 'nd', 3: 'rd' }[Number(n) % 10] || 'th';
  return `${n}${suf}`;
}
const ROMAN = { 2: 'ii', 3: 'iii', 4: 'iv', 5: 'v', 6: 'vi', 7: 'vii', 8: 'viii', 9: 'ix', 10: 'x' };

// Ordinal/season marker strings on NORMALIZED slug/title text
// (normalize strips separators: 'boku-no-hero-academia-2nd-season' →
// 'bokunoheroacademia2ndseason').
function seasonMarkerStrings(k) {
  const marks = [`${ordinalWord(k)}season`, `season${k}`];
  return marks;
}
// Cleaned season name for arc matching: strip generic words, keep a token
// long enough to be distinctive ("Entertainment District Arc" →
// "entertainmentdistrict"; "Season 2" → '' because ordinals already cover it).
function seasonTokenFor(seasonName) {
  const cleaned = normalize(String(seasonName || '')).replace(/season|arc|the|special|specials|ova|part|prologue|recap/g, '');
  return cleaned.length >= 5 ? cleaned : '';
}

// Score a search article against the request. Returns { score, guarded } —
// guarded=true means the article is a DIFFERENT SHOW (spinoff/special whose
// name merely CONTAINS the base — measured wrong-ship class: "One Piece:
// Heroines" for a One Piece request, "Vigilante: Boku no Hero Academia
// Illegals 2nd Season" for MHA, the JJK movie-compilation) and must never
// ship: honest zero beats wrong content (Castle Task 143 lesson). The guard
// checks what FOLLOWS the base prefix in slug/title: allowed suffixes are
// the season signal itself (arc token, ordinals, roman) plus the site's
// standard edition words; any other ≥3-char leftover is a different show.
// Task 569b (measured 2026-11-15): gogoanime.by re-branded its series slugs
// with the site's own SEO suffix — series/solo-leveling-season-2-gogoanime-
// online/ (title attr "… GoGoanime"). 'gogo'/'gogoanime' are SITE-BRAND
// tokens, not show-name tokens: an article must still START with the request
// base to be scored at all, so whitelisting them cannot open a wrong-show
// door — it only stops the leftover guard from rejecting the site's own
// canonical naming. Order matters: 'gogoanime' MUST strip before 'gogo'
// (longest-first) — 'gogo' first would leave 'anime' as a ≥3 leftover and
// the article stays guarded (measured: the first ship attempt zeroed on
// exactly this ordering).
const REST_ALLOWED = ['online', 'eng', 'english', 'dubbed', 'subbed', 'series', 'arc', 'the', 'season', 'episode', 'movie', 'part', 'special', 'ova', 'recap', 'watch', 'prologue', 'gogoanime', 'gogo'];
function scoreArticle(slug, title, baseNorm, seasonNum, seasonToken) {
  const s = normalize(slug);
  const t = normalize(decodeEntities(title));
  const startsBase = (norm) => norm.startsWith(baseNorm);
  if (!startsBase(s) && !startsBase(t)) return { score: 0, guarded: true };
  const restFrom = (norm) => norm.slice(baseNorm.length);
  const leftover = (norm) => {
    let rest = restFrom(norm);
    if (seasonToken) rest = rest.split(seasonToken).join('');
    rest = rest.replace(/\d+/g, '');
    for (const w of REST_ALLOWED) rest = rest.split(w).join('');
    return rest.replace(/st|nd|rd|th/g, '').length;
  };
  const guarded = startsBase(s) ? leftover(s) >= 3 : leftover(t) >= 3;
  let score = 0;
  if (seasonToken && (s.includes(seasonToken) || t.includes(seasonToken))) score += 5;
  for (let k = 2; k <= 12; k++) {
    const marks = seasonMarkerStrings(k);
    const hit = marks.some((m) => s.includes(m) || t.includes(m));
    if (hit && k === seasonNum) score += 4;
    else if (hit) {
      // Task 569b (measured): a WRONG-SEASON ordinal is a different ship, not
      // a point deduction — Solo Leveling S1's TMDB season name normalizes to
      // a token the S2 slug contains, so the +5 outscored the −4 and an S1
      // request shipped S2E1 cards. Guard it like a different show.
      return { score: -99, guarded: true };
    }
  }
  const roman = ROMAN[seasonNum];
  if (roman && (s.endsWith(roman) || s.includes(`${roman}season`))) score += 2;
  return { score, guarded };
}

// Task 285 RE (measured live on the new gogoanime.by): when the TV seasons
// are absent the site canonical-redirects the BARE franchise slug into a
// film-compilation series — /series/jujutsu-kaisen/ →
// /series/jujutsu-kaisen-shimetsu-kaiyuu-zenpen-watch/ whose "episodes" are
// the movie split into parts (search for the franchise returns ONLY that
// film; every TV slug 301-homes). Episode-page existence can't catch this —
// the film's episode-1 page EXISTS (measured 4 player rows) — so a JJK S1E1
// request shipped MOVIE streams (malId 57658 = the film, not TV 40748).
// Reject resolved slugs carrying film-part markers; romaji arc-season slugs
// never carry these tokens, so the guard cannot over-reject seasons.
const FILM_PART_TOKENS = ['zenpen', 'kouhen', 'kanketsu', 'gekijouban', 'movie'];
function resolvedSlugIsFilmPart(slug) {
  const n = normalize(slug);
  return FILM_PART_TOKENS.some((tok) => n.includes(tok));
}

// Task 569b: season agreement between an elected prefix/category slug and
// the REQUEST (new-theme vote gate). pN is normalized. A prefix may ride a
// request only when it starts with one of the request's base names AND its
// season signal matches: a numeric/ordinal marker for k === seasonNum, or
// the arc seasonToken; a WRONG-season marker always rejects; a markerless
// prefix rides S1 requests only (a bare gogo series legitimately holds S1 —
// the Task-285 law: bare's episode-N page is S1 content, never a sequel's).
function prefixMatchesRequest(pN, baseNorms, seasonNum, seasonToken) {
  if (!pN) return false;
  const base = (baseNorms || []).find((b) => b && pN.startsWith(b));
  if (!base) return false;
  // Wrong-season ordinal FIRST — the arc token must never outvote it (the
  // Task-569b measured wrong-ship: an S1 request whose season-name token is
  // contained in the S2 prefix).
  for (let k = 2; k <= 12; k++) {
    const hit = seasonMarkerStrings(k).some((m) => pN.includes(m));
    if (hit) return k === seasonNum;
  }
  if (seasonToken && pN.includes(seasonToken)) return true;
  return seasonNum === 1;
}

// Task 569b: new-theme vote bridge (measured 2026-11-15, sandbox + prod
// egress). gogoanime.by re-branded its series slugs (series/solo-leveling →
// series/solo-leveling-season-2-gogoanime-online/) and the rebranded SERIES
// pages load their own episode rows via AJAX (dramastream theme) — the
// server HTML carries only the latest-episodes SIDEBAR (other shows'). The
// page still emits its canonical old-style /category/… link (measured:
// series/solo-leveling-season-2-gogoanime-online/ → category/solo-leveling-
// season-2-anime-online/), and THAT page keeps the own-episode rows server-
// side (prefix solo-leveling-season-2-arise-from-the-shadow, 4 own votes vs
// 8 sidebar singles — own prefix wins the majority). When the fetched page
// yields no slug-related votes, harvest its category links that pass the
// request's base+season gate (≤2 bounded fetches) and merge THEIR votes.
// The episode-page existence check stays the ground truth, and the season
// gate keeps an S1 request off an S2 prefix (wrong-ship law).
async function bridgeCategoryVotes(body, reqCtx) {
  const seen = new Set();
  const picks = [];
  for (const m of body.matchAll(/\/category\/([a-z0-9-]+)\//g)) {
    const c = m[1];
    if (seen.has(c)) continue;
    seen.add(c);
    if (prefixMatchesRequest(normalize(c), reqCtx.baseNorms, reqCtx.seasonNum, reqCtx.seasonToken)) {
      picks.push(c);
      if (picks.length >= 2) break;
    }
  }
  const out = [];
  for (const c of picks) {
    const cr = await fetchTextFollow(`${BASE}/category/${c}/`, { Referer: `${BASE}/` });
    if (cr && cr.body) out.push(...prefixVotes(cr.body));
  }
  return out;
}

function extractSearchArticles(html) {
  const out = [];
  for (const m of html.matchAll(/<article class="bs"[\s\S]*?<\/article>/g)) {
    const slug = m[0].match(/gogoanime\.by\/(?:series|category)\/([a-z0-9-]+)\//)?.[1];
    const title = m[0].match(/title="([^"]+)"/)?.[1] || '';
    if (slug) out.push({ slug, title: decodeEntities(title) });
  }
  return out;
}

// Episode-prefix votes from the series page's OWN episode links — the
// episode prefix ≠ series slug (measured) and sidebar rows carry other
// shows' episodes (measured). Returns [prefix, votes] entries.
function prefixVotes(seriesHtml) {
  const votes = new Map();
  for (const m of seriesHtml.matchAll(/(?:series|category)\/([a-z0-9-]+)\/|\/([a-z0-9-]+)-episode-\d+-english-(?:subbed|dubbed)\//g)) {
    const epPrefix = m[2];
    if (!epPrefix) continue;
    votes.set(epPrefix, (votes.get(epPrefix) || 0) + 1);
  }
  return [...votes.entries()];
}

async function seriesBySlug(slug, episodeForCheck = null, reqCtx = null) {
  const r = await fetchTextFollow(`${BASE}/series/${slug}/`, { Referer: `${BASE}/` })
    || await fetchTextFollow(`${BASE}/category/${slug}/`, { Referer: `${BASE}/` });
  if (!r || !r.body) return null;
  let path = '';
  try { path = new URL(r.finalUrl).pathname; } catch { return null; }
  // Missing slugs 301 to the HOMEPAGE — its latest-episode sidebar votes a
  // trending show's prefix (measured: tsuihou-sareta… leaked into every
  // ladder miss). A valid series/category page never has an empty slug.
  const finalSlug = path.split('/').filter(Boolean).pop() || '';
  if (!/\/series\/|\/category\//.test(path) || !finalSlug) {
    console.log(`[gogoanime] series probe ${slug} → ${r.finalUrl.slice(0, 60)} (redirect/home — reject)`);
    return null;
  }
  // Series pages list only the LATEST episodes server-side (measured: the
  // Frieren page carries eps 25-28 + a latest-episodes sidebar of OTHER
  // shows), so prefer a voted prefix that is slug-RELATED over the raw
  // majority; the sidebar noise can out-vote a thin own-episode list.
  // Task 569b: when the page carries NO slug-related votes (the rebranded
  // series pages AJAX their own rows away), bridge to the page's own
  // /category/ page and vote there under the base+season gate.
  // Task 572 (measured 2026-11-15, prod + sandbox): the rebranded series
  // page now ships its OWN episode rows server-side again — but the row
  // prefix carries the ARC NAME, not the series slug (measured Solo
  // Leveling S2: series/solo-leveling-season-2-gogoanime-online/ votes
  // solo-leveling-season-2-arise-from-the-shadow ×5 vs 1-vote sidebar
  // singles, and the page emits NO solo-leveling /category/ link anymore,
  // so the 569b bridge has nothing to bridge). Slug startsWith can never
  // relate the arc prefix, so the correct own prefix was rejected as a
  // "generic shell". FIX: the relation gate now also accepts a voted
  // prefix that passes the SAME base+season law the bridge votes must pass
  // (prefixMatchesRequest — base-name prefix + matching season marker,
  // wrong-season always rejects). The generic-shell guard survives: a
  // trending sidebar row of a DIFFERENT show fails the base-name prefix,
  // and the episode-page existence check stays the ground truth behind
  // this gate.
  const sN = normalize(finalSlug);
  const ctxCanRelate = reqCtx && Array.isArray(reqCtx.baseNorms) && reqCtx.baseNorms.length > 0;
  let votes = prefixVotes(r.body);
  let related = votes.filter(([p]) => {
    const pN = normalize(p);
    return pN && (pN.startsWith(sN) || sN.startsWith(pN)
      || (ctxCanRelate && prefixMatchesRequest(pN, reqCtx.baseNorms, reqCtx.seasonNum, reqCtx.seasonToken)));
  });
  if (!related.length && reqCtx && Array.isArray(reqCtx.baseNorms) && reqCtx.baseNorms.length) {
    const bridged = await bridgeCategoryVotes(r.body, reqCtx);
    if (bridged.length) {
      votes = votes.concat(bridged);
      related = votes.filter(([p]) => {
        const pN = normalize(p);
        return pN && (pN.startsWith(sN) || sN.startsWith(pN)
          || prefixMatchesRequest(pN, reqCtx.baseNorms, reqCtx.seasonNum, reqCtx.seasonToken));
      });
    }
  }
  const pool = related.length ? related : votes;
  if (!pool.length) return null;
  const prefix = pool.sort((a, b) => b[1] - a[1])[0][0];
  if (!related.length) {
    // Missing slugs soft-200 as a GENERIC shell (measured: every nonexistent
    // slug serves the same 141416-byte page whose votes are the trending
    // sidebar) — no slug-related prefix means reject.
    console.log(`[gogoanime] series probe ${slug} → page prefix ${prefix} unrelated to slug — generic shell, reject`);
    return null;
  }
  return { slug: finalSlug, prefix };
}

// Rung A: search across the name chain → ordered candidate slugs (scored,
// spinoff-guarded). Rung B: derived slug ladder (gogo's own measured naming
// patterns) + bare-base last resort (flat-numbered long-runners like One
// Piece live under ONE series for all seasons). handleInternal validates the
// merged candidate list against the SITE ITSELF (series page votes + episode
// page existence) — the episode page is the ground truth, so the fallback
// order can stay aggressive without shipping wrong content.
// Search-result cache: gogo rate-limits repeated identical searches (measured
// flaky 200/429 across rapid /stream rounds), and the battery of season
// requests re-queries the same franchise names constantly. 30min hit / 2min
// miss — same shape as the slug cache.
const SEARCH_CACHE_TTL_HIT = 30 * 60 * 1000;
const SEARCH_CACHE_TTL_MISS = 2 * 60 * 1000;
const searchCache = new Map(); // normalized query → { hit, articles, ts }
const SEARCH_CACHE_MAX = 600;

async function searchArticlesCached(q) {
  const key = normalize(q);
  if (!key) return null;
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < (cached.articles.length ? SEARCH_CACHE_TTL_HIT : SEARCH_CACHE_TTL_MISS)) {
    return cached.articles;
  }
  const r = await fetchText(`${BASE}/?s=${encodeURIComponent(q)}`, { Referer: `${BASE}/` });
  const articles = r && r.body ? extractSearchArticles(r.body) : null;
  while (searchCache.size >= SEARCH_CACHE_MAX) searchCache.delete(searchCache.keys().next().value);
  searchCache.set(key, { articles: articles || [], ts: Date.now() });
  return articles;
}

async function searchCandidateSlugs(names, baseNorms, seasonNum, seasonToken) {
  const ranked = [];
  let articlesSeen = false; // ANY real result for a queried name — used by the
  // caller to decide whether the TMDB alias rung is worth firing.
  for (const name of names) {
    const q = String(name || '').trim();
    if (!q) continue;
    const articles = await searchArticlesCached(q);
    console.log(`[gogoanime] search "${q}" → ${articles ? articles.length : 'fetch-fail'} article(s)`);
    if (!articles || !articles.length) continue;
    articlesSeen = true;
    for (const a of articles) {
      // Try EVERY name in the chain (English name, original, aliases) — the
      // first baseNorm being guarded must not exclude an article that the
      // romaji alias legitimately matches (measured: MHA's Final Season
      // article only matches via "Boku no Hero Academia").
      let best = null;
      for (const bn of baseNorms) {
        const res = scoreArticle(a.slug, a.title, bn, seasonNum, seasonToken);
        if (!res.guarded && (best === null || res.score > best.score)) best = res;
      }
      if (best) ranked.push({ slug: a.slug, score: best.score });
    }
    if (ranked.length && seasonNum > 1 && ranked[0].score >= 1) break; // strong hit — stop paging names
    if (ranked.length && seasonNum === 1) break;
  }
  ranked.sort((x, y) => y.score - x.score || x.slug.length - y.slug.length);
  // Acceptance thresholds: S>1 needs a real season signal (marker/arc token);
  // S1 accepts bare containment matches.
  const minScore = seasonNum > 1 ? 1 : 0;
  const slugs = ranked.filter((c) => c.score >= minScore).map((c) => c.slug);
  slugs._articles = articlesSeen;
  return slugs;
}

function ladderVariants(baseSlugs, seasonNum, seasonName) {
  const variants = [];
  const ord = seasonNum > 1 ? ordinalWord(seasonNum) : null;
  const seasonDashed = seasonName ? dashed(String(seasonName).replace(/[:\u2013\u2014]/g, ' ')) : '';
  for (const b of baseSlugs) {
    if (!b) continue;
    if (seasonNum > 1) {
      variants.push(`${b}-${ord}-season`, `${b}-${ord}-season-online`, `${b}-season-${seasonNum}`,
        `${b}-season-${seasonNum}-online`, `${b}-the-${ord}-season`);
      if (ROMAN[seasonNum]) variants.push(`${b}-${ROMAN[seasonNum]}`);
      if (seasonDashed && seasonDashed !== `season-${seasonNum}`) {
        variants.push(`${b}-${seasonDashed}`, `${b}-${seasonDashed}-series`);
      }
    } else {
      variants.push(`${b}-online`, `${b}-eng`);
    }
  }
  return [...new Set(variants)].slice(0, 8);
}

// All names joined in ONE pass (primary name → original → aliases, in that
// priority order). The caller only adds ALIASES when the primary-name search
// yielded zero articles (measured TMDB garbage: One Piece's alternative
// titles carry unrelated international titles like "Ek Tukda" whose own
// articles must never enter a One Piece request's candidate list).
async function resolveSeriesUncached(names, seasonNum, seasonName, allowBare) {
  const baseNorms = [...new Set(names.map((n) => normalize(n)).filter((n) => n.length >= 3))];
  if (!baseNorms.length) return { slugs: [], searchYielded: false };
  const seasonToken = seasonTokenFor(seasonName);
  const baseSlugs = [...new Set(names.map((n) => dashed(n)).filter(Boolean))].slice(0, 3);

  const ordered = [];
  const push = (slug) => { if (slug && !ordered.includes(slug) && ordered.length < 10) ordered.push(slug); };
  let searchYielded = false;

  if (seasonNum === 1) {
    // Bare franchise page first (S1 = the site's main series; the canonical
    // redirect resolves renamed mains — measured spy-x-family →
    // spy-x-family-season-3), then its -online/-eng forms, then search hits.
    for (const b of baseSlugs) push(b);
    for (const slug of ladderVariants(baseSlugs, seasonNum, seasonName)) push(slug);
    const searchSlugs = await searchCandidateSlugs(names, baseNorms, seasonNum, seasonToken);
    searchYielded = Boolean(searchSlugs._articles);
    for (const slug of searchSlugs) push(slug);
  } else {
    // Sequels: search hits with a real season signal, then the derived
    // ladder. The bare base joins ONLY as the absolute-numbered long-runner
    // leg (One Piece E1095 > 197 season eps) — local-numbered seasons must
    // NOT fall back to bare: bare's episode-N page is S1 content (wrong ship).
    const searchSlugs = await searchCandidateSlugs(names, baseNorms, seasonNum, seasonToken);
    searchYielded = Boolean(searchSlugs._articles);
    for (const slug of searchSlugs) push(slug);
    for (const slug of ladderVariants(baseSlugs, seasonNum, seasonName)) push(slug);
    if (allowBare) for (const b of baseSlugs) push(b);
  }

  return { slugs: ordered, searchYielded };
}

// Returns { slugs: ordered candidate slugs, searchYielded } or null —
// searchYielded tells the caller whether the name-chain search saw ANY real
// result (drives the TMDB-alias fallback decision in handleInternal).
async function resolveSeries(names, season, seasonName, allowBare, aliasSuffix = '') {
  const baseNameClean = String(names[0] || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  const seasonNum = Number(season) > 1 ? Number(season) : 1;
  // allowBare is request-dependent (absolute-episode detection) — keep it in
  // the key so a long-runner S21E1095 lookup never serves its bare-inclusive
  // candidate list to a local-numbered S21E50 lookup of the same season.
  // aliasSuffix separates the alias-fallback candidate list from the primary.
  const cacheKey = `${baseNameClean}|${seasonNum}|${allowBare ? 'abs' : 'loc'}${aliasSuffix}`;
  const cached = slugCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < (cached.hit ? SLUG_CACHE_TTL_HIT : SLUG_CACHE_TTL_MISS)) {
    return cached.hit ? { slugs: cached.candidates, searchYielded: cached.searchYielded } : null;
  }
  const clean = [...new Set(names.map((n) => String(n || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim()).filter(Boolean))];
  const res = await resolveSeriesUncached(clean, seasonNum, seasonName, allowBare);
  const payload = { slugs: res.slugs, searchYielded: res.searchYielded };
  while (slugCache.size >= SLUG_CACHE_MAX) slugCache.delete(slugCache.keys().next().value);
  slugCache.set(cacheKey, { hit: true, candidates: payload.slugs, searchYielded: payload.searchYielded, ts: Date.now() });
  return payload.slugs.length ? payload : null;
}

// ── Streamwish-family challenge chain (Task 224, all measured) ──────────────
// GET embed → 200 "Loading…" page whose window.location.replace() carries the
// challenge URL (?ch=1&js=JWT&sid) → GET it with the step-1 cookies → either
// the real player page or (egress-flagged) a parking redirect. Bounded 3 hops.
async function extractWishChain(iframeUrl, referer) {
  let cookies = [];
  const step1 = await fetchText(iframeUrl, { ...IFRAME_CONTEXT, Referer: referer });
  if (!step1) return null;
  cookies = [...cookies, ...(step1.cookies || [])];
  let body = step1.body;
  let finalUrl = iframeUrl;
  if (!body) return null;
  const challenge = body.match(/window\.location\.replace\('([^']+)'/)?.[1];
  if (challenge) {
    const cUrl = new URL(challenge, iframeUrl).href;
    const step2 = await fetchText(cUrl, { ...IFRAME_CONTEXT, 'Sec-Fetch-Site': 'same-origin', Referer: iframeUrl },
      { jarCookies: cookies.join('; ') });
    if (!step2) return null;
    cookies = [...cookies, ...(step2.cookies || [])];
    if (step2.status >= 300 && step2.status < 400 && step2.location) {
      // Parking redirect (wwN.awish.pro/?tkn=) — no player here; honest zero.
      console.log(`[gogoanime] wish chain ${new URL(iframeUrl).host} challenge → redirect ${String(step2.location).slice(0, 60)} (parking)`);
      return null;
    }
    body = step2.body;
    finalUrl = cUrl;
    if (!body) return null;
  }
  const master = body.match(/["']((?:https?:)?\/\/[^"'\s]+\.m3u8[^"'\s]*)["']/)?.[1]
    || body.match(/file:\s*["']([^"']+\.(?:m3u8|mp4)[^"']*)["']/)?.[1];
  if (!master) return null;
  const abs = new URL(master, finalUrl).href;
  // Ship-time validation: the master must actually answer from this egress.
  const probe = await fetchTextFollow(abs, { Referer: new URL(finalUrl).origin + '/' });
  if (!probe || !probe.body) return null;
  const isHls = probe.body.includes('#EXTM3U');
  if (!isHls && !/^\s*[A-Za-z0-9]/.test(probe.body)) return null; // mp4 binary gate is upstream; only ship valid-200 content
  return { url: abs, format: isHls ? 'hls' : 'mp4', referer: new URL(finalUrl).origin + '/' };
}

// ── episode → server rows ────────────────────────────────────────────────────
// Returns { primary, secondaries } — primary is the Mega-family chain
// (preferred, real height + subs + provider label); secondaries are
// wish/dood-family cards validated at ship time (honest zeros upstream).
async function resolveEpisode(episodeUrl, ctx, doodExtractor, { capPlayerFetches = 4, preloadedHtml = null } = {}) {
  const epHtml = preloadedHtml
    || (await fetchTextFollow(episodeUrl, { Referer: `${BASE}/` }).then((r) => (r ? r.body : null)));
  if (!epHtml || !epHtml.includes('player-type-link')) {
    console.log(`[gogoanime] ep page ${epHtml ? 'no player rows' : 'fetch failed'}: ${episodeUrl}`);
    return null;
  }
  // Task 607: the 2026-11 rebuild wraps the row label in <span class="ws-t">
  // (`<li … data-src="…"><span class="ws-t">Mega</span><span class="ws-q">HD</span></li>`)
  // — the old bare-text tail (`>\s*Label\s*<`) matched 0 rows on every episode
  // page (measured live: sousou-no-frieren-2nd-season-episode-10-english-subbed/
  // carries 2 <li> rows, both span-wrapped). Capture the row's inner HTML and
  // pull the label from the first span, falling back to tag-stripped text.
  const rows = [...epHtml.matchAll(/<li[^>]*player-type-link[^>]*data-src="([^"]+)"[^>]*>([\s\S]{0,300}?)<\/li>/g)]
    .map((m) => {
      const label = m[2].match(/<span[^>]*>\s*([^<]+?)\s*<\/span>/)?.[1]
        || m[2].replace(/<[^>]+>/g, ' ');
      return [label.trim(), decodeEntities(m[1])];
    })
    .filter(([, src]) => /^https?:\/\//.test(src));
  console.log(`[gogoanime] ${episodeUrl.split('.by/')[1]} rows: ${rows.map(([l]) => l).join(',') || '(none)'}`);

  let playerFetches = 0;
  const resolvePlayerIframe = async (playerUrl, referer) => {
    if (playerFetches >= capPlayerFetches) return null;
    playerFetches++;
    const r = await fetchTextFollow(playerUrl, { Referer: referer });
    if (!r || !r.body) return null;
    const iframe = r.body.match(/<iframe[^>]+src="([^"]+)"/)?.[1];
    return iframe ? new URL(iframe, playerUrl).href : null;
  };

  const out = { primary: null, secondaries: [] };

  // Task 360: blogger rows must be caught BEFORE the generic iframe walk —
  // the /player/?source=blogger JW payload has NO static <iframe> (jwplayer()
  // setup in script), so resolvePlayerIframe returns null and the old loop
  // skipped the row entirely. Same-host player URLs route here first.
  const isSameHostPlayerRow = (u) => {
    try { return new URL(u).host === new URL(BASE).host && /\/player\//.test(u); }
    catch { return false; }
  };

  // Prefer rows already labeled mega for the primary; resolve remaining rows
  // for secondaries. Bounded by capPlayerFetches overall.
  const ordered = [...rows.filter(([l]) => /mega/i.test(l)), ...rows.filter(([l]) => !/mega/i.test(l))];
  for (const [label, playerUrl] of ordered) {
    if (playerFetches >= capPlayerFetches) break;

    // (e-pre) same-host /player/ rows — JW payload with direct googlevideo
    // MP4s (Task 360: the site's ONLY live row class — megavid/megaplay/wish/
    // dood rows are gone from gogoanime.by; Frieren ep-25 carries a single
    // "SD" blogger row). Payload: `var sources = [{file,label,type},…]` with
    // `var fileUrl` fallback. Range-verified live: 206/302→206 video/mp4 from
    // the sandbox AND 200 from Render's egress; the redirect chain carries
    // ipbypass=yes (the `ip=` param is informational — no ip-lock). Ship-time
    // validation per doctrine: bounded range probe, definitive 4xx/5xx drops
    // the row, network-error KEEPS (Task 38). Ships direct (directPreferred)
    // — no proxy hop, no Referer (NO_REFERER_HOSTS covers the host).
    if (isSameHostPlayerRow(playerUrl)) {
      if (out.primary) continue;
      playerFetches++;
      const page = await fetchTextFollow(playerUrl, { Referer: episodeUrl }).then((r) => (r ? r.body : null));
      if (!page) { console.log('[gogoanime] blogger player fetch-fail/redirect'); continue; }
      let files = [];
      try {
        const arr = page.match(/var\s+sources\s*=\s*(\[[\s\S]*?\]);/)?.[1];
        if (arr) {
          files = JSON.parse(arr)
            .filter((x) => x && typeof x.file === 'string' && /^https?:\/\//.test(x.file))
            .map((x) => ({ file: x.file, label: x.label || null }));
        }
      } catch { /* fall through to fileUrl */ }
      if (!files.length) {
        const fu = page.match(/var\s+fileUrl\s*=\s*"([^"]+)"/)?.[1];
        if (fu && /^https?:\/\//.test(fu)) files = [{ file: fu, label: null }];
      }
      const seenF = new Set();
      files = files.filter((f) => (seenF.has(f.file) ? false : (seenF.add(f.file), true)));
      if (!files.length) {
        console.log(`[gogoanime] blogger player no sources (payload ${page.length}b, jw=${page.includes('jwplayer')})`);
        continue;
      }
      const probeOk = async (u) => {
        try {
          // Task 390: full policy per probe — u is upstream-derived (player payload);
          // EGRESS_PRIVATE refuses → row dropped (never "keep" on a refusal).
          const r = await guardedProbeFetch(u, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(6000), redirect: 'follow' });
          try { await r.body?.cancel(); } catch { /* already closed */ }
          if (r.ok || r.status === 206) return true;
          // 401/403/429 = ip-class gate (googlevideo flags datacenter probes;
          // the player's residential IP decides — site-parity, Task 38).
          if (r.status === 404 || r.status === 410) return false; // definitive death
          return true; // 3xx / 4xx-ip-class / odd — unproven ≠ dead
        } catch (e) {
          if (e?.code === 'EGRESS_PRIVATE') return false; // refused target — fail closed
          return true; // network error ≠ player verdict
        }
      };
      const primary = files.find((f) => f.label) || files[0];
      if (await probeOk(primary.file)) {
        out.primary = {
          kind: 'blogger',
          master: primary.file,
          height: primary.label ? (parseInt(primary.label, 10) || null) : null,
          tracks: [],
          provider: 'Blogger',
          siteLabel: label,
        };
        for (const f of files) {
          if (f.file === primary.file) continue;
          out.secondaries.push({ label: 'Blogger', siteLabel: label, url: f.file, format: 'mp4', direct: true });
        }
        console.log(`[gogoanime] blogger primary ${primary.label || 'unlabeled'} + ${out.secondaries.length} extra (payload ${page.length}b)`);
      } else {
        console.log('[gogoanime] blogger primary probe dead (HTTP 4xx/5xx) — honest row skip');
      }
      continue;
    }

    const iframe = await resolvePlayerIframe(playerUrl, episodeUrl);
    if (!iframe) continue;
    console.log(`[gogoanime] row "${label}" iframe ${iframe.slice(0, 80)}`);

    // (a) megavid.buzz — real height, multi-language subs, provider label.
    // The sub episode page's row lineup often carries TWO Mega rows
    // (/mal/<id>/<ep>/sub AND /dub — measured MHA Final Season): the second
    // one is captured as a dub primary so the dub audio leg needs no extra
    // episode-page fetch (gogo's dubbed pages are frequently row-less).
    const mv = iframe.match(/^https?:\/\/megavid\.buzz(\/mal\/[^?#]+)/);
    if (mv && out.primary && /\/dub(\/|$|\?)/.test(mv[1]) && !out.dubPrimary) {
      const dubPage = await fetchText(`https://megavid.buzz${mv[1]}`, { ...IFRAME_CONTEXT, Referer: playerUrl });
      if (dubPage && dubPage.status === 200 && dubPage.body) {
        const dubSourceUrl = dubPage.body.match(/"sourceUrl":"([^"]+)"/)?.[1];
        if (dubSourceUrl) {
          const dubSrc = await fetchText(new URL(dubSourceUrl, 'https://megavid.buzz').href, {
            Referer: `https://megavid.buzz${mv[1]}`,
            'X-Requested-With': 'XMLHttpRequest',
            Accept: 'application/json,text/plain,*/*',
          });
          if (dubSrc && dubSrc.body) {
            try {
              const dj = JSON.parse(dubSrc.body);
              const dubMaster = dj?.source || dj?.sources?.file;
              if (dubMaster && /^https?:\/\//i.test(dubMaster)) {
                const dubMasterBody = await fetchText(dubMaster, { Referer: 'https://megavid.buzz/' });
                if (dubMasterBody && dubMasterBody.body && dubMasterBody.body.includes('#EXTM3U')) {
                  const dubHeight = Number(dubMasterBody.body.match(/RESOLUTION=\d+x(\d+)/)?.[1]) || 1080;
                  out.dubPrimary = { kind: 'megavid', master: dubMaster, height: dubHeight, tracks: Array.isArray(dj.tracks) ? dj.tracks : [], provider: dj.provider || null };
                }
              }
            } catch { /* honest skip */ }
          }
        }
      }
      continue;
    }
    if (mv && !out.primary) {
      const page = await fetchText(`https://megavid.buzz${mv[1]}`, { ...IFRAME_CONTEXT, Referer: playerUrl });
      if (!page || page.status !== 200 || !page.body) continue;
      const sourceUrl = page.body.match(/"sourceUrl":"([^"]+)"/)?.[1];
      if (!sourceUrl) {
        console.log(`[gogoanime] megavid page ${page.body.length}b no sourceUrl — payload=${page.body.includes('player-payload')} blocked=${page.body.includes('blocked-screen')} head=${page.body.replace(/\s+/g, ' ').slice(0, 110)}`);
        continue;
      }
      const src = await fetchText(new URL(sourceUrl, 'https://megavid.buzz').href, {
        Referer: `https://megavid.buzz${mv[1]}`,
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json,text/plain,*/*',
      });
      if (!src || !src.body) continue;
      let j = null;
      try { j = JSON.parse(src.body); } catch { console.log(`[gogoanime] source non-JSON: ${src.body.slice(0, 90)}`); continue; }
      const master = j?.source || j?.sources?.file;
      // The megavid master has NO .m3u8 extension (cdnx.aniwatchtv.site/uwu/<blob>
      // serves the manifest regardless of extension) — accept any http URL here;
      // the content validation below decides HLS or not.
      if (!master || !/^https?:\/\//i.test(master)) { console.log(`[gogoanime] source json no master (keys: ${Object.keys(j || {}).join(',')})`); continue; }
      // Ship-time validation + real height from the master manifest.
      const masterBody = await fetchText(master, { Referer: 'https://megavid.buzz/' });
      if (!masterBody || !masterBody.body || !masterBody.body.includes('#EXTM3U')) continue;
      const height = Number(masterBody.body.match(/RESOLUTION=\d+x(\d+)/)?.[1]) || 1080;
      out.primary = { kind: 'megavid', master, height, tracks: Array.isArray(j.tracks) ? j.tracks : [], provider: j.provider || null };
      continue;
    }

    // (b) megaplay.su embed — direct JWPlayer media playlist (no height, no subs)
    if (/^https?:\/\/megaplay\.su\/embed\.php\?sid=/.test(iframe) && !out.primary) {
      const embedHtml = await fetchTextFollow(iframe, { Referer: playerUrl }).then((r) => (r ? r.body : null));
      if (!embedHtml) continue;
      const file = embedHtml.match(/file:\s*["']([^"']+\.m3u8[^"']*)["']/)?.[1];
      if (!file) continue;
      const body = await fetchText(file, {});
      if (!body || !body.body || !body.body.includes('#EXTM3U')) continue;
      out.primary = { kind: 'mpsu', master: file, height: null, tracks: [], provider: null, siteLabel: label };
      continue;
    }

    // (c) Streamwish-family rows — challenge chain, ship-time validated.
    if (WISH_HOST_RE.test(new URL(iframe).host)) {
      if (out.secondaries.some((s) => s.label === 'Streamwish')) continue;
      const chain = await extractWishChain(iframe, playerUrl);
      if (chain) {
        out.secondaries.push({ label: 'Streamwish', siteLabel: label, ...chain });
      } else {
        console.log(`[gogoanime] wish chain no extract (challenge/egress) ${new URL(iframe).host}`);
      }
      continue;
    }

    // (d) Doodstream rows — mirror-rotation extractor, ship-time validated.
    if (DOOD_HOST_RE.test(new URL(iframe).host)) {
      if (out.secondaries.some((s) => s.label === 'Doodstream')) continue;
      try {
        const res = await doodExtractor.extract(ctx, new URL(iframe), {});
        const ok = (res || []).find((r) => !r.error && (r.format === Format.hls || r.format === Format.mp4) && r.url);
        if (ok) out.secondaries.push({ label: 'Doodstream', siteLabel: label, url: String(ok.url), format: ok.format === Format.hls ? 'hls' : 'mp4', proxied: true });
        else console.log(`[gogoanime] dood extractor honest-zero ${new URL(iframe).host}`);
      } catch (e) {
        console.log(`[gogoanime] dood extractor ERR ${e?.message}`);
      }
      continue;
    }
    // Other rows (Vidhide alions.pro …) — no integrable extractor. Blogger
    // rows are handled pre-iframe (Task 360 e-pre); same-host /player/ URLs
    // never reach the iframe walk.
  }
  return out;
}

export class Gogo extends Source {
  constructor(fetcher) {
    super();
    this.id = 'gogoanime';
    this.label = 'GogoAnime';
    this.contentTypes = ['series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // NuvioExtractor routing (self-registers NUVIO_ROUTED_SOURCE_IDS):
    // - megavid leg: extension-less master + Referer → nuvioForceHls →
    //   /proxy?forceHls=1 (content check + tree rewrite, AniChan class)
    // - megaplay.su leg: .m3u8 + no Referer → NuvioExtractor's direct-URL
    //   branch ships it as Format.hls (gate-free master, measured)
    // - Streamwish leg: challenge-minted master is egress-IP-bound (streamwish
    //   family token class, Task 186 precedent) → pre-wrapped through
    //   /proxy?hls=1 so the SERVER fetches the whole tree.
    // - Doodstream leg: DoodStream extractor already ships /range-proxy wraps
    //   (Task 176 IP-lock fix) — cards carry the self-host URL unchanged.
    this.usesNuvioExtractor = true;
    this.tags = ['Anime', 'Sub+Dub', 'HLS', '1080p', 'Subtitles', 'Multi-Audio'];
    this.animeOnly = true;
    this.doodExtractor = new DoodStream(fetcher, console);
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Anime gate (Task 224 fix): a transient TMDB failure previously printed
    // "not anime" and hard-zeroed — retry once, then proceed to mapping and
    // let the honest series-resolution decide. Only a POSITIVE non-anime
    // verdict zeroes early.
    let meta = null;
    for (let i = 0; i < 2 && !meta; i++) {
      try {
        const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}&language=en-US`;
        const r = await guardedProbeFetch(url, { signal: AbortSignal.timeout(8000) }); // refusal → catch → meta stays null (best effort)
        if (r.ok) meta = await boundedFetchJson(r)
      } catch { /* best effort */ }
    }
    if (meta && !(meta.original_language === 'ja' && (meta.genres || []).some((g) => g.id === 16))) {
      console.log(`[gogoanime] tmdb ${tmdbId.id} not anime — honest zero`);
      return [];
    }
    if (!meta) console.log(`[gogoanime] tmdb ${tmdbId.id} meta unavailable — proceeding to mapping`);

    const season = tmdbId.season || 1;
    const episode = tmdbId.episode || 1;
    const [name] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = `${name} ${TmdbId.formatSeasonAndEpisode(tmdbId)}`;

    // Name chain, two-phase: the primary name (+ latin original_name) first.
    // TMDB ALIASES only join when the primary search yielded ZERO real
    // articles — measured garbage: One Piece's alternative titles carry
    // unrelated international titles ("Ek Tukda", "Budak Getah") whose own
    // articles must never enter a One Piece request's candidate list. The
    // romaji shows that NEED aliases (Frieren/AoT/MHA) have CJK originals
    // and zero primary-name results, so the fallback fires exactly for them.
    const nameChain = [name];
    if (meta?.original_name && meta.original_name !== name && normalize(meta.original_name)) {
      nameChain.push(meta.original_name);
    }
    const seasonName = (meta?.seasons || []).find((s) => Number(s.season_number) === season)?.name || '';
    const seasonEpCount = Number((meta?.seasons || []).find((s) => Number(s.season_number) === season)?.episode_count) || 0;
    // Absolute-numbered long-runner detection: the requested episode number
    // exceeds the TMDB season's own episode count (One Piece S21E1095 vs 197
    // season eps) — the franchise's bare gogo series legitimately holds those
    // absolute pages.
    const absoluteNumbered = seasonEpCount > 0 && episode > seasonEpCount;
    // Flat-series cumulative leg: gogo often holds ALL seasons of a franchise
    // in ONE series with broadcast (absolute) episode numbering (measured
    // math: Demon Slayer S3E1 = TV episode 26+7+1 = 34). When the requested
    // season is locally numbered, that cumulative page is a legitimate leg —
    // validated by the episode-existence check like every other candidate.
    const prevSeasonEpSum = season > 1
      ? (meta?.seasons || []).filter((s) => s.season_number >= 1 && s.season_number < season)
        .reduce((acc, s) => acc + (Number(s.episode_count) || 0), 0)
      : 0;
    // prevSum > 0 guards against a rate-limited TMDB response with missing
    // season data — that would fabricate a bogus "episode = requested" leg.
    const cumulativeEpisode = season > 1 && !absoluteNumbered && prevSeasonEpSum > 0
      ? prevSeasonEpSum + episode
      : null;
    const allowBare = season === 1 || absoluteNumbered || !seasonTokenFor(seasonName);
    const primary = await resolveSeries(nameChain, season, seasonName, allowBare);
    let resolved = primary;
    if (primary && !primary.searchYielded) {
      try {
        const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}/alternative_titles?api_key=${TMDB_PRIMARY}`;
        const r = await guardedProbeFetch(url, { signal: AbortSignal.timeout(8000) }); // refusal → catch → honest continue without aliases
        if (r.ok) {
          const j = await boundedFetchJson(r)
          const aliases = [];
          for (const row of j.results || []) {
            const t = String(row.title || '').trim();
            if (t && !nameChain.includes(t) && /^[A-Za-z0-9 :'\u2019\-.]+$/.test(t) && normalize(t).length >= 4) {
              aliases.push(t);
              if (aliases.length >= 3) break;
            }
          }
          if (aliases.length) {
            const withAliases = await resolveSeries([...nameChain, ...aliases], season, seasonName, allowBare, '+a');
            if (withAliases?.slugs?.length) resolved = withAliases;
          }
        }
      } catch { /* honest continue */ }
    }

    const candidateSlugs = resolved?.slugs || [];
    console.log(`[gogoanime] candidates (${resolved === primary ? 'primary' : 'aliases'}): ${candidateSlugs.join(', ') || '(none)'}`);
    if (!candidateSlugs?.length) {
      console.log(`[gogoanime] no series match for "${name}" S${season} — honest zero`);
      return [];
    }

    const hostUrl = ctx?.hostUrl ? new URL(ctx.hostUrl) : null;
    // Task 360: /dl play-time wrap eligible only behind a PUBLIC https host —
    // private/dev hosts would fail the Task-343 public-URL ship boundary and
    // silently zero the source in local diagnostics.
    const canWrapDl = !!(hostUrl && hostUrl.protocol === 'https:' &&
      !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)$/.test(hostUrl.hostname));
    // Per-height index counter for /dl payloads (VidEasy Task-150 contract):
    // {r:'gogo', id, s, e, q: height|'', i: per-height index} re-resolves at
    // play time — googlevideo blogger tokens are session-bound (measured:
    // 206 at mint, 403 at play within the hour) so a direct card dies in the
    // player's list cache.
    const dlHCount = new Map();
    const gogoDlUrl = (master, height) => {
      if (!canWrapDl) return master;
      const key = height || '';
      const i = dlHCount.get(key) || 0;
      dlHCount.set(key, i + 1);
      return new URL(
        `/dl/${encodeDl({ r: 'gogo', id: Number(tmdbId.id), s: season || 0, e: episode || 0, q: key, i })}`,
        hostUrl,
      ).href;
    };
    const results = [];
    let mapped = null;

    // Candidate legs: (slug, episode) pairs. Bare-base slugs get a second leg
    // at the cumulative absolute episode when the season is locally numbered
    // (flat-series franchises); everything else uses the requested episode.
    const shortestBase = dashed(nameChain[0]);
    // Flat-series cumulative leg runs regardless of allowBare — it is a
    // purpose-built (slug, absolute-episode) pair validated by the same
    // episode-existence check as every other candidate. Placed right after
    // the search-hit legs (which are the strongest signals) and before the
    // ladder probes, whose slug patterns rarely exist for arc-named seasons.
    const cumulativeLeg = cumulativeEpisode && shortestBase
      ? [{ slug: shortestBase, episode: cumulativeEpisode }] : [];
    const bareLegs = candidateSlugs
      .filter((slug) => cumulativeLeg.length && slug === shortestBase)
      .map((slug) => ({ slug, episode: cumulativeEpisode }));
    const legs = [
      ...candidateSlugs.filter((slug) => !bareLegs.some((l) => l.slug === slug)).map((slug) => ({ slug, episode })),
      ...cumulativeLeg,
      ...bareLegs,
    ];

    // Validate candidates against the SITE ITSELF: series page (canonical
    // redirect + episode-prefix votes) -> episode page existence (sub leg is
    // the existence probe; dub resolves identically). Episode pages are the
    // ground truth - aggressive slug fallbacks can never ship wrong content.
    // Task 569b: request context for the series vote gate (base names +
    // season signal) — same scorer inputs resolveSeriesUncached uses.
    const reqCtx = {
      baseNorms: [...new Set(nameChain.map((n) => normalize(n)).filter((n) => n.length >= 3))],
      seasonNum: Number(season) > 1 ? Number(season) : 1,
      seasonToken: seasonTokenFor(seasonName),
    };
    let epPageForSub = null;
    let dubPrimaryFromSub = null;
    for (let candIdx = 0; candIdx < Math.min(legs.length, 10); candIdx++) {
      const { slug, episode: legEp } = legs[candIdx];
      const series = await seriesBySlug(slug, null, reqCtx);
      if (!series) continue;
      if (resolvedSlugIsFilmPart(series.slug)) {
        console.log(`[gogoanime] candidate ${slug} → resolved "${series.slug}" is a film-part/compilation series — wrong ship, next candidate`);
        continue;
      }
      const subUrl = `${BASE}/${series.prefix}-episode-${legEp}-english-subbed/`
      const subFetch = await fetchTextFollow(subUrl, { Referer: `${BASE}/` });
      const subPage = subFetch ? subFetch.body : null;
      if (!subPage || !subPage.includes('player-type-link')) {
        console.log(`[gogoanime] candidate ${slug} → no episode ${legEp} page (${series.prefix}) [${subPage ? `200 ${subPage.length}b no player rows` : 'fetch-fail/redirect'}] — next candidate`);
        continue;
      }
      results.length = 0;
      mapped = series;
      epPageForSub = subPage;
      for (const audio of ['sub', 'dub']) {
        const episodeUrl = `${BASE}/${series.prefix}-episode-${legEp}-english-${audio === 'dub' ? 'dubbed' : 'subbed'}/`;
        let ep = null;
        try {
          ep = await resolveEpisode(episodeUrl, ctx, this.doodExtractor,
            audio === 'sub' ? { preloadedHtml: epPageForSub } : {});
        } catch { ep = null; }
        if (!ep && audio === 'dub' && dubPrimaryFromSub) ep = { primary: dubPrimaryFromSub, secondaries: [] };
        if (!ep) continue;
        if (audio === 'sub') dubPrimaryFromSub = ep.dubPrimary || null;
        const langTag = audio === 'dub' ? ' [DUB]' : ' [SUB]';

        // Subtitle tracks (megavid leg only): VTTs 403 headerless — 200 with
        // the sub's OWN origin as Referer (measured), so pre-wrap through
        // /subfix (server-side fetch + Task 143 spam-strip).
        const subs = (ep.primary?.tracks || [])
          .filter((t) => (t.kind || 'captions') !== 'thumbnails' && (t.file || t.url))
          .map((t, i) => {
            const raw = t.file || t.url;
            let url = raw;
            if (hostUrl) {
              const sf = new URL('/subfix', hostUrl);
              sf.searchParams.set('url', raw);
              sf.searchParams.set('referer', new URL(raw).origin + '/');
              url = sf.href;
            }
            return { id: `gogo-${audio}-${i}`, url, lang: t.label || t.lang || 'English' };
          });

        if (ep.primary) {
          const providerTag = ep.primary.provider ? ` · ${ep.primary.provider}` : '';
          const quality = ep.primary.height ? `${ep.primary.height}p` : 'HD';
          const isBlogger = ep.primary.kind === 'blogger';
          results.push({
            url: isBlogger ? gogoDlUrl(ep.primary.master, ep.primary.height) : ep.primary.master,
            quality,
            title: `[GogoAnime ${ep.primary.kind}] ${isBlogger ? 'Direct' : 'HLS'}${langTag}${providerTag}${subs.length ? ` · ${subs.length} subs` : ''}`,
            name: isBlogger ? 'GogoAnime - Blogger' : 'GogoAnime - megavid',
            // megavid leg: the master path has no .m3u8 extension, so the card
            // carries its real (measured-passing) Referer — buildStreamResults
            // then marks the ambiguous URL nuvioForceHls and NuvioExtractor routes
            // it through /proxy?forceHls=1 where the content check + tree rewrite
            // happen. megaplay.su leg: .m3u8 URL, gate-free → ships direct.
            headers: ep.primary.kind === 'megavid' ? { Referer: 'https://megavid.buzz/' } : {},
            // Task 360 blogger leg: DIRECT googlevideo MP4 (Range-verified both
            // egresses, ip param unenforced — ipbypass=yes in the redirect
            // chain) → directPreferred ships the raw URL, no proxy hop.
            ...(isBlogger ? { directPreferred: true } : {}),
            ...(subs.length ? { subtitles: subs } : {}),
            _serverName: isBlogger ? `GogoAnime Blogger${langTag}` : `GogoAnime Mega${langTag}`,
            _lang: audio,
          });
        }

        // Secondary servers (Task 224): wish/dood/blogger rows as extra cards.
        for (const sec of ep.secondaries || []) {
          if (sec.direct) {
            // Task 360 blogger HQ: /dl-wrapped googlevideo MP4 — fresh mint at
            // play (session-bound tokens), no Referer (NO_REFERER_HOSTS).
            results.push({
              url: gogoDlUrl(sec.url, null),
              quality: 'HD',
              title: `[GogoAnime ${sec.label}] Direct${langTag}`,
              name: `GogoAnime - ${sec.label.toLowerCase()}`,
              directPreferred: true,
              _serverName: `GogoAnime ${sec.label} HQ${langTag}`,
              _lang: audio,
            });
          } else if (sec.proxied) {
            // DoodStream extractor already wrapped the URL through self-host
            // /range-proxy — ship unchanged, no extra headers needed.
            results.push({
              url: sec.url,
              quality: /hd/i.test(sec.siteLabel || '') ? 'HD' : 'SD',
              title: `[GogoAnime ${sec.label}] ${sec.format === 'hls' ? 'HLS' : 'Direct'}${langTag}`,
              name: `GogoAnime - ${sec.label.toLowerCase()}`,
              _serverName: `GogoAnime ${sec.label}${langTag}`,
              _lang: audio,
            });
          } else if (hostUrl && /^https?:\/\//.test(sec.url || '')) {
            // Wish family: minted on THIS egress → keep the whole tree
            // server-side through /proxy (hls=1 rewrites child playlists).
            const px = new URL('/proxy', hostUrl);
            px.searchParams.set('url', sec.url);
            px.searchParams.set('referer', sec.referer || new URL(sec.url).origin + '/');
            if (sec.format === 'hls') px.searchParams.set('hls', '1');
            results.push({
              url: px.href,
              quality: /^sd$/i.test(sec.siteLabel || '') ? 'SD' : 'HD',
              title: `[GogoAnime ${sec.label}] HLS${langTag}`,
              name: `GogoAnime - ${sec.label.toLowerCase()}`,
              _serverName: `GogoAnime ${sec.label}${langTag}`,
              _lang: audio,
            });
          }
        }
      }
      if (results.length) break;
      console.log(`[gogoanime] candidate ${slug} yielded 0 — ${candIdx < legs.length - 1 ? 'trying next candidate' : 'honest zero'}`);
    }

    if (!results.length) {
      console.log(`[gogoanime] ${title} → 0 (no live rows on any candidate)`);
      return [];
    }

    const built = buildStreamResults({
      streams: results,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja],
      ctx,
    });

    for (const r of built) {
      const m = results.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._serverName) r.meta.serverName = m._serverName;
      if (m._lang === 'dub') r.meta.countryCodes = [CountryCode.multi, CountryCode.en];
    }

    console.log(`[gogoanime] ${title} → ${built.length} card(s) (${mapped.slug} · prefix ${mapped.prefix})`);
    return built;
  }
}
