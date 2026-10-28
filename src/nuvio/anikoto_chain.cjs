// src/nuvio/anikoto_chain.cjs
// an!koto (anikototv.com — the current domain of the anikoto.cz platform)
// cracked end-to-end from the live site (Task 250, all steps measured):
//
//   1. CATALOG  GET https://anikototv.com/filter-index.json
//               → static 7978-row index (n=english, j=romaji, an[]=native,
//                 s=slug, f=TV|Movie, tt=total episodes, y=year …).
//               The site's own live-search fetches this file and filters
//               client-side — so it IS the search API. Cached 6h.
//   2. PAGE     GET https://anikototv.com/watch/{slug}/
//               → per-title player token F="…" (inline const, plus the
//                 .eplist a[data-num] episode numbers). Cached 30min.
//   3. MINT     GET https://play.anikototv.com/get/<encodeURIComponent(F.ep.sv.lang)>
//               (Referer: https://play.anikototv.com/watch)
//               → { mode: "embed", info: "<urlsafe-b64>" }  |  { mode:"mock" }
//               mock responses are honest ("Server N is not wired yet — MAL …").
//   4. OPEN     unscramble(info): AES-256-GCM, key = atob(PAGE_KEY) (32B),
//               iv = info[0..12], ct+tag = info[12..]
//               PAGE_KEY = "ftqPWnK1A1VU7JFMLIxyCoFGWKeh5dmvDd34azebmgU"
//               (static in the play page bundle). → megaplay.buzz embed URL,
//               e.g. https://megaplay.buzz/stream/s-2/10789/sub
//   5. PLAY     the megaplay embed is resolved by the repo's Megaplay
//               extractor (data-id → getSourcesNew → enc decrypt → full HLS
//               tree validation → /proxy with Referer + proxied VTT subs).
//
// Server numbers sv=1..4 map to the site's server pills; measured 2026-10-12:
// sv2 is the wired megaplay server (sv1/sv3 answer mock, sv4 404s on some
// titles). Probe order [2,3,4] per language; mock/404 answers are skipped.
//
// User's screenshots (img_5122/5123): the platform plays with SUB+DUB and
// multiple servers; anikoto.cz is the same brand but CF-challenges server
// fetches — anikototv.com answers clean to curl and got-scraping.

'use strict';

const crypto = require('crypto');
const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 390 (audit-cf-run1: nuvio-bare-fetch-tier anikoto_chain.cjs): entry+final-hop egress policy on scraper rungs
const { assertPublicProbeHop, assertPublicProbeUrl, guardedProbeFetch } = require('../utils/guardedProbe.cjs');

const BASE = 'https://anikototv.com';
const PLAY = 'https://play.anikototv.com';
const PLAY_REFERER = `${PLAY}/watch`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// AES-256-GCM key (the play page base64-DECODES this string into 32 bytes)
const PAGE_KEY = 'ftqPWnK1A1VU7JFMLIxyCoFGWKeh5dmvDd34azebmgU';
const KEY_BYTES = Buffer.from(PAGE_KEY, 'base64');

// Probing budget — sv1 is a "not wired yet" mock on every measured title.
const SERVER_ORDER = [2, 3, 4];
const LANGS = ['sub', 'dub'];
const GET_TIMEOUT_MS = 10000;

// ── HTTP ─────────────────────────────────────────────────────────────────────
let _gs = null;
async function getGs() {
  if (_gs !== null) return _gs;
  try { _gs = (await import('got-scraping')).gotScraping; }
  catch { _gs = false; }
  return _gs;
}

async function getText(url, { referer, accept, timeout = 15000 } = {}) {
  const gs = await getGs();
  const headers = {
    'User-Agent': UA,
    'Accept': accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    ...(referer && { Referer: referer }),
  };
  if (gs) {
    await assertPublicProbeHop(url); // per-hop entry name+DNS policy on the chain walk (got cannot take the dispatcher)
    const res = await gs.get(url, { headers, timeout: { request: timeout }, throwHttpErrors: false, http2: false });
    return { status: res.statusCode, body: String(res.body || '') };
  }
  const r = await guardedProbeFetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  return { status: r.status, body: await boundedFetchText(r) };
}

// ── AES-GCM unscramble (play page's own `unscramble`, ported 1:1) ────────────
function unscramble(b64url) {
  const raw = Buffer.from(String(b64url).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (KEY_BYTES.length !== 32) throw new Error('bad PAGE_KEY');
  if (raw.length < 12 + 16) throw new Error('payload too short');
  const iv = raw.subarray(0, 12);
  const ct = raw.subarray(12);
  const d = crypto.createDecipheriv('aes-256-gcm', KEY_BYTES, iv);
  d.setAuthTag(ct.subarray(ct.length - 16));
  return Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString('utf8');
}

// ── Catalog (the site's search API) ──────────────────────────────────────────
const CATALOG_TTL = 6 * 60 * 60 * 1000; // static file — 6h
let catalogRows = null;
let catalogAt = 0;
let catalogInflight = null;

async function getCatalog() {
  if (catalogRows && Date.now() - catalogAt < CATALOG_TTL) return catalogRows;
  if (catalogInflight) return catalogInflight;
  catalogInflight = (async () => {
    const { status, body } = await getText(`${BASE}/filter-index.json`, { referer: `${BASE}/home/`, accept: 'application/json', timeout: 20000 });
    if (status !== 200) throw new Error(`catalog HTTP ${status}`);
    const rows = JSON.parse(body);
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('catalog empty');
    catalogRows = rows;
    catalogAt = Date.now();
    return rows;
  })().finally(() => { catalogInflight = null; });
  return catalogInflight;
}

// Shared normalizer (repo convention)
function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Season markers inside titles — the catalog models seasons as SEPARATE rows
// ("Jujutsu Kaisen Season 2", romaji "… 2nd Season").
function seasonMarkRe(n) {
  const num = Number(n);
  if (!num || num < 1) return null;
  return new RegExp(`(?:season|part)\\s*0*${num}(?:\\D|$)|(?:\\b0*${num}(?:st|nd|rd|th)\\b)|(?:\\b${'i'.repeat(num)}\\b)`);
}

function scoreRow(queryNorm, row) {
  const cands = [row.n, row.j, ...(Array.isArray(row.an) ? row.an : [])];
  let best = 0;
  for (const c of cands) {
    const t = normalizeTitle(c);
    if (!t) continue;
    if (t === queryNorm) best = Math.max(best, 100);
    else if (t.includes(queryNorm) || queryNorm.includes(t)) {
      best = Math.max(best, Math.min(t.length, queryNorm.length) / Math.max(t.length, queryNorm.length) * 90);
    }
  }
  return best;
}

// Row picker — season-aware (the vidy leg's measured pattern):
//   S≥2: marker-carrying rows on a matching base win BEFORE the exact step
//        (the base row exactly equals the query and would otherwise win).
//   S1 / movies: best score, ties prefer rows WITHOUT a marker, then the
//        requested type (TV vs Movie). Contains-picks must share the first
//        word (a wrong-show card is worse than an honest zero).
// Exported for unit tests.
function pickCatalogRow(rows, name, wantMovie, season) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const q = normalizeTitle(name);
  if (!q) return null;
  const seasonNum = Number(season) || 1;
  const mark = seasonMarkRe(seasonNum);
  const baseOf = (row) => {
    const t = normalizeTitle(row.n);
    return mark ? t.replace(mark, ' ').replace(/\s+/g, ' ').trim() : t;
  };

  if (seasonNum > 1 && mark) {
    let pick = null;
    let pickScore = 0;
    for (const r of rows) {
      const t = normalizeTitle(r.n);
      if (!mark.test(t)) continue;
      const base = baseOf(r);
      if (!(base === q || base.startsWith(q) || q.startsWith(base))) continue;
      // Score the row's STRIPPED-BASE candidates against the query — the base
      // is the show identity ("jujutsu kaisen" exact-matches), the marker only
      // disambiguates the season. Scoring the full title instead under-rates
      // short names ("Jujutsu Kaisen" vs "… Season 2" → 54.8 contains) and
      // let the S1 row win (measured live, Task 250).
      let s = 0;
      for (const c of [base, ...(Array.isArray(r.j) ? [] : [normalizeTitle(r.j).replace(mark, ' ').replace(/\s+/g, ' ').trim()])]) {
        if (!c) continue;
        if (c === q) s = Math.max(s, 100);
        else if (c.includes(q) || q.includes(c)) s = Math.max(s, Math.min(c.length, q.length) / Math.max(c.length, q.length) * 90);
      }
      if (s >= 60 && s > pickScore) { pick = r; pickScore = s; }
    }
    if (pick) return pick;
  }

  const wantType = wantMovie ? 'movie' : 'tv';
  let best = null;
  let bestScore = 0;
  for (const r of rows) {
    const s = scoreRow(q, r);
    if (s < 60) continue;
    // contains-picks must share the first word
    if (s < 100 && normalizeTitle(r.n).split(' ')[0] !== q.split(' ')[0]) continue;
    // season 1 prefers marker-free rows on ties (S2+ never reaches this loop)
    const hasMark = /\b(season|part)\s*\d|\b\d?(st|nd|rd|th)\b|\bii+\b/i.test(normalizeTitle(r.n));
    const adj = s + (seasonNum === 1 && hasMark ? -0.5 : 0);
    const typeBonus = String(r.f || '').toLowerCase() === wantType ? 0.25 : 0;
    const total = adj + typeBonus;
    if (total > bestScore) { best = r; bestScore = total; }
  }
  return best;
}

// ── Watch page (per-title player token + episode list) ───────────────────────
const PAGE_TTL = 30 * 60 * 1000;
const pageCache = new Map(); // slug → { token, eps: Set<int>, ts }

async function getPage(slug) {
  const hit = pageCache.get(slug);
  if (hit && Date.now() - hit.ts < PAGE_TTL) return hit;
  const { status, body } = await getText(`${BASE}/watch/${encodeURIComponent(slug)}/`, { referer: `${BASE}/home/` });
  if (status !== 200 || !body) throw new Error(`watch HTTP ${status}`);
  const token = (body.match(/F="([A-Za-z0-9_-]{20,})"/) || [])[1] || null;
  const eps = new Set([...body.matchAll(/data-num="?(\d+)"?/g)].map((m) => parseInt(m[1], 10)));
  if (!token) throw new Error('watch page has no player token');
  const page = { token, eps, ts: Date.now() };
  pageCache.set(slug, page);
  if (pageCache.size > 200) {
    const now = Date.now();
    for (const [k, v] of pageCache) if (now - v.ts > PAGE_TTL) pageCache.delete(k);
  }
  return page;
}

// ── /get/ mint + decrypt ─────────────────────────────────────────────────────
async function mintEmbed(token, ep, sv, lang) {
  const hash = `${token}.${ep}.${sv}.${lang}`;
  const { status, body } = await getText(`${PLAY}/get/${encodeURIComponent(hash)}`, {
    referer: PLAY_REFERER, accept: 'application/json', timeout: GET_TIMEOUT_MS,
  });
  if (status !== 200) return null;
  let j;
  try { j = JSON.parse(body); } catch { return null; }
  if (!j || j.mode !== 'embed' || typeof j.info !== 'string') return null; // mock / not wired
  try {
    const url = unscramble(j.info);
    if (!/^https:\/\//.test(url)) return null;
    assertPublicProbeUrl(url); // adopted (decrypted) embed URL — policy-checked before it is returned/shipped
    return url;
  } catch { return null; }
}

// Resolve all embeds for one slug+episode. Returns [{ lang, server, url }].
async function resolveEmbeds(slug, ep) {
  const page = await getPage(slug);
  const epNum = Number(ep) || 1;
  if (page.eps.size > 0 && !page.eps.has(epNum)) return []; // episode not in catalog row
  const out = [];
  const seen = new Set();
  for (const lang of LANGS) {
    for (const sv of SERVER_ORDER) {
      const url = await mintEmbed(page.token, epNum, sv, lang);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const sm = url.match(/\/(s-\d+)\//);
      out.push({ lang, server: sm ? sm[1] : `sv${sv}`, url });
    }
  }
  return out;
}

module.exports = {
  BASE,
  PLAY,
  PAGE_KEY,
  getCatalog,
  pickCatalogRow,
  getPage,
  mintEmbed,
  resolveEmbeds,
  unscramble,
  seasonMarkRe,
  normalizeTitle,
};
