// KatDrama — new.katmoviehd.top (movies) + new.katdrama.my (TV) scraper
// =========================================================================
// Task 209 — production port of the user-uploaded src/nuvio draft
// (/home/z/my-project/upload/KatDrama.js), live-verified against the real
// sites before porting. Zero-breakage: self-contained CJS module, no
// changes to any other source's code path.
//
// CHAIN (SvelteKit sites — all data via __data.json NDJSON endpoints):
//   1. TMDB title → site search  GET /__data.json?x-sveltekit-invalidated=01&q=<title>&page=1
//   2. Devalue-unpack the NDJSON chunks → {items:[{slug, post_title}]}
//   3. Token-match TMDB title against post titles/slugs, prefer "<title> Season N"
//   4. Post content: GET /<slug>/__data.json… → post_content (HTML fallback)
//   5. Link families extracted from the content:
//        - links.kmhd.me/play?id=…   (episode PLAYLIST — per-file keys)
//        - links.kmhd.me/file/<id>   (single files, episode-marker-attributed)
//        - hubcloud.<tld>/drive/…    (page URLs → HubExtractor resolves)
//        - new<g>.gdflix.<tld>/…     (page URLs → HubExtractor resolves)
//        - mnmcloud.fun/files/<id>   (public API → proxy_url direct final)
//        - gofile.io/d/<id>          (best-effort guest-API direct final)
//   6. kmhd file ids → POST /api/touchme/<id>?c=hubdrive_res → hubcloud page
//
// LIVE MEASURED (sandbox, 2026-10-07, curl transport):
//   - Mufasa (movie 762509): post → new4.gdflix.dad page (the uploaded draft
//     missed gdflix and grabbed a DEAD pixeldrain link instead — pixeldrain
//     finals on this site measured 404 {"success":false} → never shipped)
//   - money-heist-s2 (TV 71446): posts carry gofile.io episode links
//   - animecube-style quality tags 1080p/720p/480p/4k parsed from labels
//
// TRANSPORT: both sites + gofile are Cloudflare-JA3-gated — node undici gets
// the "Just a moment…" 403 while curl passes (measured). fetchText/fetchJson
// use plain fetch first and fall back to fetchWithCurl (utils/cf-fetch.cjs)
// on 403/empty. The old draft's bare global fetch zero'd every request here.
//
// CARD CONTRACT (consumed by src/source/KatDrama.js):
//   { url, quality: '2160p'|'1080p'|…, _label, _hubPage: true|false }
//   - _hubPage:true  → page URL (hubcloud/gdflix) — shipped raw as a card;
//     NuvioExtractor returns [] for HUB_HOST_PATTERN hosts and the registry
//     hands it to HubExtractor for server-side resolution (Task 41/51/199 path).
//   - _hubPage:false → direct final (mnmcloud proxy_url / gofile direct).

'use strict';

const { fetchWithCurlGuarded, isChallengeBody } = require('../utils/cf-fetch.cjs');
// run-6 fix (confirmed low: sibling-rung asymmetry): non-curl rungs re-run
// the final-hop policy on their effective URL (mapple pattern).
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
const { TMDB_PRIMARY } = require('../utils/site-secrets.cjs');
const { boundedFetchJson, boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 209b: got-scraping middle step — the repo's proven CF bypass on Render
// (cf-fetch.cjs decision order §4.4: got-scraping first for CF hosts). Measured
// from sandbox: got-scraping passes BOTH katmoviehd + katdrama NDJSON endpoints
// where undici 403s; curl passes sandbox-side but Render-egress 403s are
// IP-reputation-tier — got-scraping (Chrome TLS) is the strongest Render bet.
let _gsHelper;
function getGsHelper() {
  if (_gsHelper !== undefined) return _gsHelper;
  try { _gsHelper = require('./got_scraping_helper.cjs'); }
  catch { try { _gsHelper = require(require('path').join(__dirname, 'got_scraping_helper.cjs')); } catch { _gsHelper = null; } }
  return _gsHelper;
}

const PROVIDER = 'KatDrama';
const BASE_URL = 'https://new.katmoviehd.top';   // movies (also hosts TV posts)
const ALNT_URL = 'https://new.katdrama.my';      // TV-first site
const KMHD_URL = 'https://links.kmhd.me';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const TMDB_API = 'https://api.themoviedb.org/3';

// Whole-sweep deadline (the wrapper races at 32s; leave it 4s to enrich).
const SWEEP_DEADLINE_MS = 28000;

// hub-family PAGE hosts the addon's HubExtractor resolves server-side.
const HUB_PAGE_RE = /hubcloud\.[a-z.]{2,6}\/drive\/[A-Za-z0-9_-]+|hubdrive\.[a-z.]{2,6}\/file\/[A-Za-z0-9_-]+|(?:[a-z0-9-]+\.)?gdflix\.[a-z.]{2,6}\/(?:file|mfile|d)\/[A-Za-z0-9_.-]+/gi;
// gofile folder/file pages (best-effort — host was unreachable from the
// sandbox egress (curl exit 28/000, 15s), reachable from other egresses).
const GOFILE_RE = /gofile\.io\/d\/([A-Za-z0-9]+)/gi;
// pixeldrain finals measured DEAD on this site (404 {"success":false}) —
// never ship (the uploaded draft's only card was one of these).

// ─── transport: plain fetch → curl fallback ────────────────────────────────
let _transportLog = [];
function logTransport(msg) {
  _transportLog.push(msg);
  if (_transportLog.length > 12) _transportLog.shift();
}
function resetLog() { _transportLog = []; }
function getLog() { return _transportLog.slice(); }

async function fetchText(url, extraHeaders) {
  const headers = Object.assign({
    'User-Agent': UA,
    'Accept': 'text/html,application/json,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  }, extraHeaders || {});
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 12000);
    const res = await fetch(url, { headers, signal: ctl.signal });
    clearTimeout(t);
    assertPublicFinalHopUrl(res && res.url); // run-6 fix: post-redirect effective URL
    if (res.ok) return await boundedFetchText(res)
    logTransport(`${truncUrl(url)} → HTTP ${res.status} (plain)`);
  } catch (e) {
    logTransport(`${truncUrl(url)} → ${String(e?.cause?.code || e?.name || e.message).slice(0, 40)} (plain)`);
  }
  // got-scraping — Chrome-TLS CF bypass (works where undici is JA3-gated)
  const gs = getGsHelper();
  if (gs && typeof gs.httpGet === 'function') {
    try {
      const body = await gs.httpGet(url, { headers, timeout: 20000, onResponse: (eff) => assertPublicFinalHopUrl(eff) });
      // Task 210: centralized challenge detection — CF's current managed page
      // has no "Just a moment" marker; accepting it here silently killed the
      // NDJSON parse AND starved the curl rung (measured zero cards).
      if (body && String(body).length > 0 && !isChallengeBody(body)) return String(body);
      logTransport(`${truncUrl(url)} → ${body ? 'CF-challenge' : 'empty'} (got-scraping)`);
    } catch (e) {
      logTransport(`${truncUrl(url)} → ${String(e.message).slice(0, 50)} (got-scraping)`);
    }
  }
  // curl fallback — last-resort JA3 pass.
  // Task 291: guarded path — entry + effective-URL final-hop egress policy.
  try {
    const r = await fetchWithCurlGuarded(url, { headers, maxTimeSec: 18 });
    if (r.text) return r.text;
    logTransport(`${truncUrl(url)} → empty (curl)`);
  } catch (e) {
    logTransport(`${truncUrl(url)} → ${String(e.message).slice(0, 60)} (curl)`);
  }
  return '';
}

async function fetchJson(url, options) {
  const text = await fetchText(url, options?.headers);
  try { return JSON.parse(text); } catch { return null; }
}

function truncUrl(u) { return String(u).replace(/^https?:\/\//, '').slice(0, 72); }

// ─── devalue NDJSON unpacking (SvelteKit __data.json) ──────────────────────
function unpackDevalue(encoded) {
  const resolved = new Array(encoded.length);
  const resolving = new Set();
  function resolveValue(value) {
    if (typeof value === 'number') return get(value);
    if (Array.isArray(value)) return value.map((item) => (typeof item === 'number' ? get(item) : item && typeof item === 'object' ? resolveValue(item) : item));
    if (value && typeof value === 'object') {
      const out = {};
      for (const key in value) { const child = value[key]; out[key] = typeof child === 'number' ? get(child) : child && typeof child === 'object' ? resolveValue(child) : child; }
      return out;
    }
    return value;
  }
  function get(index) {
    if (index < 0 || index >= encoded.length) return index;
    if (resolved[index] !== undefined) return resolved[index];
    if (resolving.has(index)) return null;
    resolving.add(index);
    const raw = encoded[index];
    if (typeof raw === 'number') resolved[index] = raw;
    else if (Array.isArray(raw)) resolved[index] = raw.map((item) => (typeof item === 'number' ? get(item) : item && typeof item === 'object' ? resolveValue(item) : item));
    else if (raw && typeof raw === 'object') {
      const out = {};
      for (const key in raw) { const child = raw[key]; out[key] = typeof child === 'number' ? get(child) : child && typeof child === 'object' ? resolveValue(child) : child; }
      resolved[index] = out;
    } else resolved[index] = raw;
    resolving.delete(index);
    return resolved[index];
  }
  for (let i = 0; i < encoded.length; i++) if (resolved[i] === undefined) get(i);
  return resolved;
}

function parseNdjsonChunks(text) {
  const results = [];
  for (const line of String(text || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && obj.type === 'chunk' && obj.data) results.push(unpackDevalue(obj.data));
    } catch { }
  }
  return results;
}

function extractSearchItems(chunks) {
  for (const chunk of chunks) {
    for (const entry of chunk) {
      if (!entry) continue;
      if (entry.items && Array.isArray(entry.items)) return entry;
      if (entry.data && entry.data.items) return entry.data;
    }
  }
  return null;
}

function extractPostContent(chunks) {
  for (const chunk of chunks) {
    for (const entry of chunk) {
      if (!entry) continue;
      if (entry.post_content && typeof entry.post_content === 'string') return entry.post_content;
      if (entry.data && entry.data.post_content) return entry.data.post_content;
    }
  }
  return null;
}

function extractPlaylistEntry(chunks) {
  for (const chunk of chunks) {
    for (const entry of chunk) {
      if (entry && entry._id && entry.info) return entry;
    }
  }
  return null;
}

// ─── helpers ────────────────────────────────────────────────────────────────
function decodeEntities(str) {
  return String(str == null ? '' : str)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#8211;|&ndash;/g, '-').replace(/&#8212;|&mdash;/g, '-')
    .replace(/&#8217;|&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function parseQuality(text) {
  const match = String(text || '').match(/\b(2160p|1440p|1080p|720p|480p|360p)\b/i) || String(text || '').match(/\b4k\b/i);
  if (!match) return '';
  const q = match[1] ? match[1].toLowerCase() : match[0].toLowerCase();
  return q === '4k' ? '2160p' : q;
}

function tokenizeTitle(str) {
  return String(str || '').toLowerCase().replace(/&amp;/g, '&').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

function resWeight(quality) {
  const q = (quality || '').toUpperCase();
  if (q === '4K' || q === '2160P') return 5;
  if (q === '1440P') return 4;
  if (q === '1080P') return 3;
  if (q === '720P') return 2;
  if (q === '480P') return 1;
  return 0;
}

// ─── site discovery (cached — the search contract is stable) ───────────────
let _searchCache = new Map(); // `${base}|${q}` → items[]
const SEARCH_TTL_MS = 10 * 60 * 1000;

async function fetchSearchPage(url, baseUrl) {
  const rawText = await fetchText(url, { Referer: baseUrl + '/' });
  const data = extractSearchItems(parseNdjsonChunks(rawText));
  return data || { items: [] };
}

async function searchSite(baseUrl, query) {
  const key = `${baseUrl}|${query.toLowerCase()}`;
  const hit = _searchCache.get(key);
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return hit.items;
  const searchData = await fetchSearchPage(
    `${baseUrl}/__data.json?x-sveltekit-invalidated=01&q=${encodeURIComponent(query)}&page=1`,
    baseUrl
  );
  const items = (searchData.items || []).filter((i) => i && i.slug);
  // Task 461 empty-poison guard (the measured Moana-2026 zero class): ONE
  // flapped search pinned [] for the full 10min TTL — every later round
  // answered in ~1s with zero logs while the title had real content
  // upstream (spaced retries all deliver). Only non-empty searches memoize;
  // honest-zeros stay uncached per the repo doctrine.
  if (items.length > 0) _searchCache.set(key, { at: Date.now(), items });
  if (_searchCache.size > 120) _searchCache = new Map([..._searchCache.entries()].slice(-60));
  return items;
}

async function fetchSlugContent(slug, baseUrl) {
  const refererHeaders = { Referer: baseUrl + '/' };
  const rawText = await fetchText(`${baseUrl}/${slug}/__data.json?x-sveltekit-invalidated=01`, refererHeaders);
  const content = extractPostContent(parseNdjsonChunks(rawText));
  if (content) return content;
  try {
    const html = await fetchText(`${baseUrl}/${slug}`, refererHeaders);
    const match = html.match(/"post_content":"([\s\S]*?)"\},"error"/);
    if (match) {
      return match[1]
        .replace(/\\u003C/g, '<').replace(/\\u003E/g, '>').replace(/\\u002F/g, '/')
        .replace(/\\"/g, '"').replace(/\\\\/g, '\\').replace(/\\n/g, '\n').replace(/\\r/g, '\r');
    }
    return html;
  } catch {
    return '';
  }
}

// ─── link extraction ────────────────────────────────────────────────────────
function extractKmhdLinks(html) {
  const links = [];
  const pattern = /<a[^>]+href=["'](?:https?:\/\/links\.kmhd\.(?:me|eu))?\/(play|file|pack)\/?(?:\?id=|=)?([A-Za-z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html))) links.push({ kind: match[1], id: match[2], label: stripTags(match[3]), at: match.index });
  return links;
}

function extractFileLinks(html) {
  const links = [];
  const pattern = /<a[^>]+href=["'](?:https?:\/\/links\.kmhd\.(?:me|eu))?\/file\/([A-Za-z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html))) links.push({ id: match[1], label: stripTags(match[2]).replace(/\s+/g, ' ').trim(), at: match.index });
  return links;
}

function extractHubcloudLinks(html) {
  const links = [];
  const pattern = /<a[^>]+href=["'](?:https?:\/\/)?(hubcloud\.(?:ist|cx|art|icu|php|[a-z]{2,6})\/drive\/[A-Za-z0-9_-]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html))) links.push({ url: 'https://' + match[1], label: stripTags(match[2]).replace(/\s+/g, ' ').trim(), at: match.index });
  return links;
}

// gdflix pages (new4.gdflix.dad measured on Mufasa; TLD-agnostic like Task 51)
function extractGdflixLinks(html) {
  const links = [];
  HUB_PAGE_RE.lastIndex = 0;
  const seen = new Set();
  let m;
  while ((m = HUB_PAGE_RE.exec(html))) {
    let u = m[0].startsWith('http') ? m[0] : 'https://' + m[0];
    u = u.replace(/&amp;/g, '&');
    if (seen.has(u)) continue;
    seen.add(u);
    const at = m.index;
    // label = the anchor text (or nearby text) — attribute by position
    const anchorEnd = html.indexOf('</a>', at);
    const anchorStart = html.lastIndexOf('<a', at);
    const label = anchorStart >= 0 && anchorEnd > anchorStart ? stripTags(html.slice(anchorStart, anchorEnd)) : '';
    if (/hubcloud|hubdrive/.test(u)) continue; // handled by the hubcloud extractor
    if (!/gdflix/i.test(u)) continue;
    links.push({ url: u, label, at });
  }
  return links;
}

function extractMnmcloudLinks(html) {
  const links = [];
  const pattern = /<a[^>]+href=["'](https?:\/\/mnmcloud\.fun\/files\/([A-Za-z0-9_-]+))["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = pattern.exec(html))) links.push({ url: match[1], id: match[2], label: stripTags(match[3]).replace(/\s+/g, ' ').trim(), at: match.index });
  return links;
}

function extractGofileIds(html) {
  const ids = new Set();
  GOFILE_RE.lastIndex = 0;
  let m;
  while ((m = GOFILE_RE.exec(html))) ids.add(m[1]);
  return [...ids];
}

// Task 212: gofile matches WITH positions — money-heist-s2-class posts carry
// PER-EPISODE gofile links (EP1→id, EP2→id, …) so the ids must be
// distributed to episode markers positionally, not shipped as one flat list.
function extractGofileLinksWithAt(html) {
  const out = [];
  GOFILE_RE.lastIndex = 0;
  let m;
  while ((m = GOFILE_RE.exec(html))) out.push({ id: m[1], at: m.index });
  return out;
}

// ─── kmhd play playlist ─────────────────────────────────────────────────────
async function fetchPlaylistData(playId) {
  const rawText = await fetchText(
    `${KMHD_URL}/play/__data.json?x-sveltekit-invalidated=01&id=${encodeURIComponent(playId)}`,
    { Referer: KMHD_URL + '/', Origin: KMHD_URL }
  );
  const playlistEntry = extractPlaylistEntry(parseNdjsonChunks(rawText));
  if (playlistEntry) return playlistEntry;
  try {
    const html = await fetchText(`${KMHD_URL}/play?id=${playId}`, { Referer: KMHD_URL + '/' });
    const info = {};
    const pattern = /(\w+):\{name:"([^"]+)"((?:,[a-z_]+:"[^"]*")*)\}/g;
    let match;
    while ((match = pattern.exec(html))) {
      const filename = match[2];
      if (!/(?:\.|\s)(mkv|mp4|avi)\b/i.test(filename)) continue;
      info[match[1]] = { name: filename };
    }
    if (Object.keys(info).length) return { _id: playId, name: 'Play ' + playId, info };
  } catch { }
  return null;
}

function parsePlaylistEpisodes(playData) {
  const episodes = [];
  const info = playData.info || {};
  for (const key of Object.keys(info)) {
    const entry = info[key];
    if (!entry || !entry.name || !/(?:\.|\s)(mkv|mp4|avi)\b/i.test(entry.name)) continue;
    const episodeTag = entry.name.match(/S(\d{1,2})\s?E(\d{1,3})/i);
    episodes.push({
      key,
      name: entry.name,
      season: episodeTag ? parseInt(episodeTag[1], 10) : 1,
      episode: episodeTag ? parseInt(episodeTag[2], 10) : episodes.length + 1,
      quality: parseQuality(entry.name),
    });
  }
  return episodes;
}

function parseSeason(title, slug) {
  const match = String(title || '').match(/Season\s*(\d+)/i) || String(slug || '').match(/-s(\d{1,2})(?:-|$)/i);
  return match ? parseInt(match[1], 10) : 1;
}

// ─── final resolvers ────────────────────────────────────────────────────────
const _touchmeCache = new Map(); // fileId → hubcloud page url
// Task 230: kmhd moved /api/touchme to POST-ONLY — GET now answers 405 on
// every call (measured live: GET 405, POST 200 {status:'Done',linkId}). The
// POST needs NO body and NO csrf — same URL, same headers, method POST.
// A stale/deleted file id answers {status:'Done'} with a hubcloud URL ending
// in '/undefined' — that MUST be rejected (the old check only caught 'None').
async function resolveTouchmeLink(fileId, code) {
  if (!fileId || !code) return null;
  const hit = _touchmeCache.get(fileId);
  if (hit) return hit;
  try {
    const url = `${KMHD_URL}/api/touchme/${encodeURIComponent(fileId)}?c=${encodeURIComponent(code)}`;
    const headers = { Referer: KMHD_URL + '/play?id=xxx', Origin: KMHD_URL, Accept: 'application/json' };
    let res = null;
    try {
      const r = await fetch(url, { method: 'POST', headers, signal: AbortSignal.timeout(12000) });
      assertPublicFinalHopUrl(r && r.url); // run-6 fix
      res = await boundedFetchJson(r).catch(() => null);
      logTransport(`${truncUrl(url)} → POST ${r.status}`);
    } catch { }
    if (!res) {
      // POST transport failed → shared fetchText ladder (plain → got-scraping
      // → curl) in case kmhd reverts to GET or hardens the POST.
      res = await fetchJson(url, { headers }).catch(() => null);
    }
    const linkId = res && res.status === 'Done' && res.linkId ? res.linkId : null;
    if (linkId && linkId !== 'None' && !/\/undefined(?:$|[/?#])/i.test(String(linkId))) {
      const outUrl = String(linkId).startsWith('http') ? linkId : `https://hubcloud.ist/${linkId}`;
      _touchmeCache.set(fileId, outUrl);
      if (_touchmeCache.size > 200) _touchmeCache.clear();
      return outUrl;
    }
    if (linkId) logTransport(`touchme ${fileId} → ${String(linkId).slice(0, 60)} (rejected)`);
  } catch { }
  return null;
}

async function resolveMnmcloud(fileId) {
  if (!fileId) return null;
  try {
    const data = await fetchJson(`https://mnmcloud.fun/api/files/${encodeURIComponent(fileId)}/public`, {
      headers: { Referer: 'https://mnmcloud.fun/' },
    });
    const proxyUrl = data && data.file && data.file.proxy_url;
    return proxyUrl || null;
  } catch {
    return null;
  }
}

// gofile guest flow — Task 212 re-measure; Task 255 re-RE (2026-10-12). gofile
// rebuilt its frontend AND moved off Cloudflare to a self-hosted GSL-HK front
// (site+main API both 202.165.70.13; gofile's own /debug page documents the
// whole contract — gofile.io/js/pages/{api,debug}.js):
//   1. Guest tokens still come from POST /accounts (empty body; GET 404s).
//   2. GET /contents/<id> is PREMIUM-GATED for unsigned/non-site clients
//      (docs verbatim: "Direct API access to listings is Premium-only: other
//      tiers receive error-notPremium"). The site exemption is the signed
//      website token: /js/wt.obf.js exposes globalThis.generateWT(accountToken)
//      → sent per js/services/contents.js getFolder() as the X-Website-Token
//      HEADER (+ X-BL language header), never as a query param.
//   3. THE SIGNATURE BINDS THE REQUEST CONTEXT (measured 2026-10-12: signing
//      the same token with vs without navigator.language yields DIFFERENT
//      hashes; gofile's debug page warns UA-spoofing extensions break it):
//      the server recomputes it from the account token, a 4-HOUR time window
//      (current+previous accepted), the User-Agent header and the X-BL header
//      (navigator.language). So the signing vm must carry navigator.language
//      === the X-BL value sent, and the UA must match GOFILE_UA everywhere.
//      A mismatched signature answers error-notPremium (the Task 254 "break")
//      and REPEATS earn a 1-hour TCP ban (debug page: "an invalid request
//      signature triggers an automatic one-hour ban").
//   4. Host ladder: the main api.gofile.io front BLACKHOLES some datacenter
//      egresses at TCP level (measured 2026-10-12 from Render + dev), while
//      gofile's own regional API hosts (DIRECT_API_HOSTS in their debug page)
//      answer. Ladder: sticky host + rotate on connect-timeout class only.
// So: mint ONE guest per process (45-min TTL, single-flight — minting per
// request trips error-rateLimit) → fetch wt.obf.js fresh (10-min TTL; on
// refresh failure reuse the previous generator up to 12h — the server keeps
// retired wt secrets ≥24h, while an UNSIGNED request is a guaranteed
// error-notPremium) → run it in a bare null-proto vm sandbox (gofile's own
// origin-served signer; no process/require/network inside) → sign with the
// language-bound context → contents via the regional-host ladder → biggest
// video child → direct link. Every step timeout-bounded, fails honest.
const GOFILE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
// Task 255: the wt signature binds navigator.language === X-BL. This value
// must stay in sync with the X-BL header in CONTENTS_HEADERS below.
const GOFILE_LANG = 'en-US';
const GOFILE_TOKEN_TTL_MS = 45 * 60 * 1000;
const GOFILE_WT_TTL_MS = 10 * 60 * 1000;
// Task 255: stale wt-generator fallback — the server keeps retired wt secrets
// for ≥24h after rotation (their contract: cleanup grace > client app age),
// while an UNSIGNED contents request is a guaranteed error-notPremium.
// 12h is well inside the grace window on both sides.
const GOFILE_WT_STALE_MS = 12 * 60 * 60 * 1000;
// Task 216: resilience for Render's SHARED egress IPs — gofile error-rateLimits
// the IP for long stretches (measured live: POST /accounts → error-rateLimit
// 77ms), and the old code then failed EVERY resolution silently. Three fixes:
//   (1) a good guest token is kept up to 24h and reused when a fresh mint is
//       rate-limited (a guest account outlives the 45-min refresh target);
//   (2) failed mints back off 60s instead of hammering /accounts per probe;
//   (3) resolved direct links cache per fileId (20 min — the source's own TTL
//       class) so refreshes never re-hit the rate-limited contents endpoint.
const GOFILE_TOKEN_STALE_MS = 24 * 60 * 60 * 1000;
const GOFILE_MINT_BACKOFF_MS = 60 * 1000;
const GOFILE_FINAL_TTL_MS = 20 * 60 * 1000;
let _gofileToken = { at: 0, token: null, inflight: null, lastMintFail: 0 };
let _gofileWt = { at: 0, generate: null };
const _gofileFinals = new Map();

// Task 216: transport ladder + hang memory. gofile/Cloudflare stalls are
// fingerprint- AND ip-dependent — measured 2026-10: curl-impersonate hangs to
// max-time on a stalled egress while undici answered error-rateLimit in 77ms
// minutes earlier, and later BOTH stalled. Ladder per request: plain fetch
// (undici) → curl-impersonate; when BOTH fail on a TIMEOUT class, remember
// the stall for 10 minutes so sweeps fail fast instead of burning 20-30s of
// the deadline per probe. Fast API responses (error-rateLimit etc.) are real
// answers — they never set the hang memory (the mint backoff handles those).
const GOFILE_HANG_MEMORY_MS = 10 * 60 * 1000;
let _gofileHangUntil = 0;

// Task 255: gofile API host ladder. Main front (api.gofile.io, 202.165.70.13
// shared with the site) blackholes some datacenter egresses at TCP level while
// the regional hosts answer — gofile ships this exact list in its own /debug
// page (DIRECT_API_HOSTS). Sticky host (30-min success TTL); rotate ONLY on
// connect-timeout class failures (a real HTTP answer like error-rateLimit is
// a reachable host — rotating it would be wrong); the rotation cursor
// persists across calls so a dead main host is only paid once per process.
const GOFILE_API_MAIN = 'https://api.gofile.io';
const GOFILE_API_HOSTS = [
  GOFILE_API_MAIN,
  'https://api-eu-par-1.gofile.io',
  'https://api-eu-gra-1.gofile.io',
  'https://api-eu-rbx-1.gofile.io',
  'https://api-na-phx-1.gofile.io',
  'https://api-na-nyc-1.gofile.io',
  'https://api-ap-sgp-1.gofile.io',
  'https://api-ap-sgp-2.gofile.io',
  'https://api-ap-hkg-1.gofile.io',
  'https://api-ap-tyo-1.gofile.io',
  'https://api-ap-tyo-2.gofile.io',
  'https://api-ap-tyo-3.gofile.io',
  'https://api-ap-syd-1.gofile.io',
  'https://api-sa-sao-1.gofile.io',
];
const GOFILE_HOST_TTL_MS = 30 * 60 * 1000;
let _gofileHostIdx = 0;
let _gofileHost = { host: GOFILE_API_HOSTS[0], at: 0 };
// Task 255: per-host blackhole memory — a host that connect-timed-out is
// skipped on later picks for 30 min instead of paying the full undici+curl
// stall (up to 16s) again per call. All-forgotten → main front anyway.
const GOFILE_HOST_FAIL_MS = 30 * 60 * 1000;
const _gofileHostFails = new Map();
function gofileApiHost() {
  if (_gofileHost.host && Date.now() - _gofileHost.at < GOFILE_HOST_TTL_MS && !_gofileHostFails.has(_gofileHost.host)) return _gofileHost.host;
  const now = Date.now();
  for (let k = 0; k < GOFILE_API_HOSTS.length; k++) {
    const candidate = GOFILE_API_HOSTS[(_gofileHostIdx + k) % GOFILE_API_HOSTS.length];
    const failedUntil = _gofileHostFails.get(candidate) || 0;
    if (now >= failedUntil) {
      _gofileHostIdx = (_gofileHostIdx + k) % GOFILE_API_HOSTS.length;
      _gofileHost = { host: candidate, at: now };
      return candidate;
    }
  }
  _gofileHost = { host: GOFILE_API_HOSTS[0], at: now };
  return _gofileHost.host;
}
// Timeout-class only — the blackhole signature. Fast HTTP-level failures
// (error-rateLimit etc.) are real answers and never rotate the host.
const GOFILE_TIMEOUT_CLASS_RE = /max-time|timeout|abort|Command failed|fetch failed/i;
async function gofileApiFetch(path, opts = {}, maxTimeSec = 8) {
  let host = gofileApiHost();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const text = await gofileFetch(host + path, opts, maxTimeSec);
      _gofileHost = { host, at: Date.now() }; // sticky success
      return text;
    } catch (e) {
      if (!GOFILE_TIMEOUT_CLASS_RE.test(String(e?.message || e)) || attempt === 1) throw e;
      _gofileHostFails.set(host, Date.now() + GOFILE_HOST_FAIL_MS);
      _gofileHostIdx = (GOFILE_API_HOSTS.indexOf(host) + 1) % GOFILE_API_HOSTS.length;
      _gofileHost = { host: null, at: 0 };
      _gofileHangUntil = 0; // the ladder overrides one blackhole stall memory
      const next = gofileApiHost();
      console.error(`[katdrama] gofile api host ${host === GOFILE_API_MAIN ? 'main front' : host} unreachable — rotating to ${next}`);
      host = next;
    }
  }
  throw new Error('gofile api host ladder exhausted');
}
async function gofileFetch(url, opts = {}, maxTimeSec = 8) {
  if (Date.now() < _gofileHangUntil) throw new Error('gofile stalled (transport hang memory)');
  const undiciHeaders = opts.headers || {};
  try {
    const r = await fetch(url, {
      method: opts.method || 'GET',
      headers: undiciHeaders,
      body: opts.body,
      signal: AbortSignal.timeout(maxTimeSec * 1000),
    });
    assertPublicFinalHopUrl(r && r.url); // run-6 fix: post-redirect effective URL
    const text = await boundedFetchText(r)
    _gofileHangUntil = 0;
    return text;
  } catch (e) {
    if (!(e && /timeout|abort/i.test(String(e?.message || e)))) {
      // a fast HTTP-level answer the caller can still inspect? undici throws
      // only on network/abort here (redirects auto-handled) — treat as fail
    }
  }
  try {
    // Task 291: guarded path — entry + effective-URL final-hop egress policy.
    const r = await fetchWithCurlGuarded(url, { ...opts, maxTimeSec });
    _gofileHangUntil = 0;
    return r.text;
  } catch (e) {
    if (/max-time|timeout|abort|Command failed/i.test(String(e?.message || e))) {
      _gofileHangUntil = Date.now() + GOFILE_HANG_MEMORY_MS;
      console.error('[katdrama] gofile both transports stalled — hanging up gofile for 10min');
    }
    throw e;
  }
}

async function getGofileGuestToken() {
  if (_gofileToken.token && Date.now() - _gofileToken.at < GOFILE_TOKEN_TTL_MS) return _gofileToken.token;
  if (_gofileToken.inflight) return _gofileToken.inflight;
  // mint backoff — an IP mid-rateLimit answers error-rateLimit in <100ms;
  // retrying per probe just extends the ban window
  if (Date.now() - _gofileToken.lastMintFail < GOFILE_MINT_BACKOFF_MS) {
    return _gofileToken.token; // stale-but-valid beats none (up to STALE below)
  }
  _gofileToken.inflight = (async () => {
    const accText = await gofileApiFetch('/accounts', {
      // Task 255: mint EXACTLY like gofile's own frontend (js/services/api.js
      // createGuestAccount) — POST with NO body and NO Content-Type. The old
      // '{}' + application/json shape started answering error-notFound
      // (measured 2026-10-12); the empty-body shape is what their site sends.
      // GET /accounts still 404s; transport ladder = undici → curl (Task 216)
      // + regional host ladder (Task 255).
      method: 'POST',
      headers: { 'User-Agent': GOFILE_UA },
    }, 8).catch(() => null);
    let token = null;
    try { token = accText ? (JSON.parse(accText)?.data?.token || null) : null; } catch { }
    if (!token) {
      // Task 216: EVERY mint failure surfaces — a prod capture must say why
      // (transport fail vs error-rateLimit vs malformed body)
      console.error(`[katdrama] gofile mint failed: ${accText ? String(accText).slice(0, 90) : 'transport failed'}`);
    }
    if (token) {
      _gofileToken = { at: Date.now(), token, inflight: null, lastMintFail: 0 };
    } else {
      _gofileToken.lastMintFail = Date.now();
      // STALE FALLBACK — a previously good token keeps the contents endpoint
      // working through an IP rateLimit window (guest accounts live >45min)
      if (_gofileToken.token && Date.now() - _gofileToken.at < GOFILE_TOKEN_STALE_MS) {
        console.error('[katdrama] gofile mint rate-limited — using stale token');
        return _gofileToken.token;
      }
      _gofileToken = { at: 0, token: null, inflight: null, lastMintFail: _gofileToken.lastMintFail };
    }
    return token;
  })();
  const t = await _gofileToken.inflight;
  _gofileToken.inflight = null;
  return t;
}

async function getGofileWtGenerator() {
  if (_gofileWt.generate && Date.now() - _gofileWt.at < GOFILE_WT_TTL_MS) return _gofileWt.generate;
  try {
    const bundle = await gofileFetch('https://gofile.io/js/wt.obf.js', {
      headers: { 'User-Agent': GOFILE_UA, Referer: 'https://gofile.io/' },
    }, 12);
    const generate = buildGofileWtGenerator(bundle);
    if (generate) {
      _gofileWt = { at: Date.now(), generate };
      return generate;
    }
  } catch { /* transport or vm failure → relay fallback below */ }
  // Task 255: the wt bundle lives on the SITE front (gofile.io) — the same
  // 202.165.70.13 edge as the main API, which some egresses have blackholed
  // while the REGIONAL API hosts (different IPs) answer. A static-file relay
  // fetch bridges exactly that split: the bundle is static JS, so relay
  // header/UA substitution is irrelevant, and the null-proto vm sandbox is
  // the containment boundary regardless of provenance. Sanity-gated: the
  // bundle must yield a working generator and a 64-hex wt or it is refused.
  for (const build of [
    (t) => `https://api.allorigins.win/raw?url=${encodeURIComponent(t)}`,
    (t) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(t)}`,
  ]) {
    try {
      // PLAIN fetch — NOT gofileFetch: the site-front stall just set the hang
      // memory, and the relays are DIFFERENT hosts that must not inherit it.
      const r = await fetch(build('https://gofile.io/js/wt.obf.js'), {
        headers: { 'User-Agent': GOFILE_UA },
        signal: AbortSignal.timeout(12000),
      });
      assertPublicFinalHopUrl(r && r.url); // run-6 fix
      const bundle = r.ok ? await boundedFetchText(r) : null;
      const generate = buildGofileWtGenerator(bundle);
      if (generate) {
        const probe = await generate('0'.repeat(32)).catch(() => '');
        if (/^[0-9a-f]{64}$/i.test(String(probe))) {
          console.error('[katdrama] gofile wt bundle fetched via relay (site front unreachable for this egress)');
          _gofileWt = { at: Date.now(), generate };
          return generate;
        }
      }
    } catch { /* next relay */ }
  }
  // Task 255: refresh failed everywhere — reuse the previous generator within
  // the server's wt-secret rotation grace rather than sending UNSIGNED
  // requests (guaranteed error-notPremium + ban risk).
  if (_gofileWt.generate && Date.now() - _gofileWt.at < GOFILE_WT_STALE_MS) {
    console.error('[katdrama] gofile wt refresh failed — using stale generator (rotation grace)');
    return _gofileWt.generate;
  }
  return null;
}

function buildGofileWtGenerator(bundle) {
  if (!bundle) return null;
  const vm = require('vm');
  // Task 252 security-audit (CONFIRMED CRITICAL): the context used to carry
  // HOST-realm navigator/location object literals — their .constructor.chain
  // reaches host Function, so a hostile bundle could mint host `process`.
  // Build them INSIDE the context instead (sandbox-realm objects; only
  // realm-neutral strings cross), mirroring the multishows fix.
  // Task 253 security-audit run-2 (CRITICAL reval: scraper-vm-host-realm-leak):
  // a plain host-realm sandbox object leaks host Object.prototype.constructor
  // (host Function) through the contextified global's prototype chain —
  // `constructor.constructor('return process')()` reached the HOST process even
  // with the 1.8.7 in-context shims. Null-prototype sandbox cuts the chain
  // (fix shape validated against the verbatim context + real bundle surface).
  const context = vm.createContext(Object.assign(Object.create(null), { __ua: GOFILE_UA, __lang: GOFILE_LANG }));
  try {
    vm.runInContext(
      // Task 255: the wt signature binds navigator.language — the server
      // recomputes it from the User-Agent + X-BL headers, so the language
      // shimmed here MUST equal GOFILE_LANG and the X-BL header MUST be
      // GOFILE_LANG (measured: same token, different navigator.language →
      // different signature → error-notPremium).
      'this.navigator = { userAgent: String(this.__ua || \'\'), language: String(this.__lang || \'en-US\'), languages: [String(this.__lang || \'en-US\'), \'en\'] };'
      + 'this.location = { href: \'https://gofile.io/\' };'
      + 'this.window = this; this.globalThis = this;',
      context, { timeout: 500 }
    );
  } catch { /* bootstrap failure = no bundle run, same as before */ }
  try {
    vm.runInContext(bundle, context, { timeout: 3000 });
  } catch {
    return null;
  }
  // Task 337 (run-10, confirmed low katdrama-vm-timeout-crossings): the vm
  // watchdog CANNOT interrupt accessor bodies or promise-reaction microtasks,
  // so every host-side crossing of the sandbox object is a timeout bypass:
  //   :769/:770  `typeof context.generateWT` / `context.globalThis.…` fire a
  //              hostile GETTER on the host stack (measured 5000ms getter
  //              under a 50ms timeout),
  //   :778       `context.__wtToken = …` fires a hostile SETTER,
  //   :779-782   the Promise.resolve adoption + .then(String(v)) reaction run
  //              user thenable/toPrimitive code as UNCAPPED microtasks.
  // Fix (all three crossings closed, locally verified):
  //   1. descriptor SHAPE-PROBE — Object.getOwnPropertyDescriptor reads the
  //      property descriptor WITHOUT invoking any accessor; only a plain
  //      data-property function passes (the second readback is dropped: the
  //      bootstrap pins window/globalThis to the context object, and bare
  //      identifiers inside the script resolve via the context global anyway).
  //   2. the token crosses via Object.defineProperty with a VALUE descriptor —
  //      defining a property never invokes setters, replaces hostile
  //      accessors when configurable, and throws (fail-closed → null) when
  //      the bundle made the slot non-configurable.
  //   3. SYNC-STRING RE-ENTRY — the re-entry script is fully synchronous and
  //      coerces INSIDE the context under the vm timeout (a hostile
  //      thenable/toPrimitive getter is now interruptible). The measured
  //      gofile bundle returns a sync string; a hypothetical promise-returning
  //      bundle would String() to '[object Object]' → token mismatch → the
  //      gofile request fails honestly → card dropped (no security change).
  const genDesc = Object.getOwnPropertyDescriptor(context, 'generateWT');
  const hasGen = Boolean(genDesc && !genDesc.get && !genDesc.set && typeof genDesc.value === 'function');
  if (!hasGen) return null;
  // Task 253 run-2 (confirmed low: vm-readback-host-stack-timeout-bypass):
  // the bundle's own function was previously stored and invoked on the HOST
  // stack, outside any vm timeout — a hostile generateWT busy-loop froze the
  // event loop (measured 2000ms drift with the vm run itself instant). The
  // cached callable still re-enters the context under a vm timeout per call.
  const generate = async (token) => {
    try {
      Object.defineProperty(context, '__wtToken', {
        value: String(token == null ? '' : token),
        writable: true, configurable: true, enumerable: false,
      });
    } catch {
      return null; // hostile/non-configurable token slot — fail closed
    }
    // The re-entry is TOTAL: a vm timeout (hostile busy-loop/toPrimitive —
    // now interruptible because nothing escapes as a microtask) or any script
    // throw degrades to '' — both production callers already map rejection to
    // ''/null (:717 probe, :853 token), so this only makes the same contract
    // local to the helper.
    let wt = '';
    try {
      wt = vm.runInContext(
        "(function(){ try { var v = (typeof generateWT === 'function') ? generateWT(__wtToken) : ''; return v == null ? '' : String(v); } catch (e) { return ''; } })()",
        context, { timeout: 3000 }
      );
    } catch { return ''; }
    return wt == null ? '' : String(wt);
  };
  _gofileWt = { at: Date.now(), generate };
  return generate;
}

// Task 255: gofile store hosts (cold4/store-*.gofile.io/download/web/…) gate
// direct file bytes behind a valid `accountToken` cookie (302 → /d/ page for
// cookie-less clients — measured: bare curl/got-scraping/fetch all 302; the
// same request with the browser session's accountToken cookie → 206 file
// bytes; Authorization: Bearer <token> also accepted server-side). Players
// cannot send cookies/headers, so resolved finals are wrapped through the
// addon's own /proxy which attaches the cookie (gofile-gated param). Fail
// open to the raw link when the origin or token is unknown (pre-255 shape).
function gofileWrapDirect(link, hostUrl) {
  if (!link) return null;
  const token = _gofileToken.token;
  if (!hostUrl || !token) return link;
  try {
    const origin = String(hostUrl).replace(/\/+$/, '');
    if (!/^https?:\/\//.test(origin)) return link;
    return `${origin}/proxy?url=${encodeURIComponent(link)}` +
      `&cookie=${encodeURIComponent(`accountToken=${token}`)}`;
  } catch { return link; }
}

async function resolveGofile(fileId, hostUrl) {
  // Task 216: resolved finals cache — a refresh inside the source TTL must
  // never re-walk the mint/sign/contents chain for the same file (the
  // contents endpoint is the step that rate-limits)
  const hit = _gofileFinals.get(fileId);
  if (hit && Date.now() - hit.at < GOFILE_FINAL_TTL_MS) return gofileWrapDirect(hit.link, hostUrl);
  try {
    const token = await getGofileGuestToken();
    if (!token) return null;
    const generate = await getGofileWtGenerator().catch(() => null);
    let wt = null;
    if (generate) {
      try { wt = await generate(token); } catch { wt = null; }
    }
    const CONTENTS_HEADERS = () => ({
      'User-Agent': GOFILE_UA,
      Authorization: `Bearer ${token}`,
      ...(wt ? { 'X-Website-Token': String(wt) } : {}),
      // Task 255: X-BL MUST equal the navigator.language shimmed into the
      // signing context (GOFILE_LANG) — the wt signature binds it.
      'X-BL': GOFILE_LANG,
    });
    const fetchContents = async (id) => gofileApiFetch(`/contents/${encodeURIComponent(id)}?page=1&pageSize=100&sortField=name&sortDirection=1`, { headers: CONTENTS_HEADERS() }, 10).catch(() => null);
    // Task 216: video pick hardened — prod measured "no video child" on a
    // real EP folder: the picker only matched top-level .mkv/.mp4/.avi names.
    // Now: type==='file' wins with a video extension, else ONE folder level
    // descends (packaged releases nest the video in a subfolder), else the
    // biggest file child regardless of extension (honest last resort), and
    // the child names are logged so a zero still explains itself.
    const pickVideo = (list) => list
      .filter((c) => c && (c.type === 'file' || c.link) && /\.(mkv|mp4|avi|ts|mov|webm|m2ts)$/i.test(c.name || ''))
      .sort((a, b) => (b.size || 0) - (a.size || 0))[0] || null;
    const contText = await fetchContents(fileId);
    if (!contText) { console.error(`[katdrama] gofile contents ${fileId}: transport failed`); return null; }
    let data = null;
    let apiStatus = null;
    try { const parsed = JSON.parse(contText); data = parsed?.data || null; apiStatus = parsed?.status || null; } catch { }
    if (!data) { console.error(`[katdrama] gofile contents ${fileId}: ${String(contText).slice(0, 90)}`); return null; }
    // Task 255: error-notFound rides an HTTP 200 with an empty data — the
    // harvested/download codes are ephemeral upstream; say so instead of the
    // opaque "no video child (?[?])".
    if (apiStatus === 'error-notFound' || (!data.children && !data.name && data.canAccess === undefined)) {
      console.error(`[katdrama] gofile contents ${fileId}: ${apiStatus || 'empty data'} — code expired/deleted upstream`);
      return null;
    }
    let children = data.children ? Object.values(data.children) : [data];
    let video = pickVideo(children);
    if (!video) {
      const folderIds = children.filter((c) => c && (c.type === 'folder' || (c.children && !c.link))).map((c) => c.id).filter(Boolean);
      for (const fid of folderIds.slice(0, 2)) {
        const subText = await fetchContents(fid);
        if (!subText) continue;
        let subData = null;
        try { subData = JSON.parse(subText)?.data || null; } catch { }
        const subChildren = subData?.children ? Object.values(subData.children) : [];
        video = pickVideo(subChildren);
        if (video) break;
      }
    }
    if (!video) {
      // last resort — biggest file child whatever it claims to be
      video = children.filter((c) => c && (c.type === 'file' || c.link))
        .sort((a, b) => (b.size || 0) - (a.size || 0))[0] || null;
    }
    const link = video && video.link ? video.link : null;
    if (link) _gofileFinals.set(fileId, { at: Date.now(), link });
    else {
      // Task 255: gate-aware zero — gofile answers 200+canAccess:false for
      // password/non-public/expired content (their manager treats it as a
      // gate, not an error). Log the flavor so a zero explains itself.
      if (data && data.canAccess === false) {
        console.error(`[katdrama] gofile contents ${fileId}: access gate (password=${data.password === true ? 'yes' : 'no'}, public=${data.public}, expire=${data.expire || 'none'}) — not fetchable as guest`);
      } else {
        console.error(`[katdrama] gofile contents ${fileId}: no video child (${children.map((c) => `${c.name || '?'}[${c.type || '?'}]`).slice(0, 5).join(', ')})`);
      }
    }
    return gofileWrapDirect(link, hostUrl);
  } catch (e) {
    console.error(`[katdrama] gofile resolve ${fileId}: ${e?.message || e}`);
    return null;
  }
}

// ─── episode-ref assembly (uploaded draft's logic, de-zero-widthed) ────────
async function resolveEpisodeRefs(content, slug, title) {
  const season = parseSeason(title, slug);
  const kmhdLinks = extractKmhdLinks(content);
  const playLink = kmhdLinks.find((l) => l.kind === 'play') || null;
  const fileLinks = extractFileLinks(content);
  const hubcloudLinks = extractHubcloudLinks(content);
  const gdflixLinks = extractGdflixLinks(content);
  const mnmcloudLinks = extractMnmcloudLinks(content);
  const gofileIds = extractGofileIds(content);

  const episodeMarkers = [];
  const downloadSectionOffset = content.search(/DOWNLOAD LINKS|Single Episodes? Link/i);
  // Task 212: TV posts label sections "EP1"/"EP 2" (measured on
  // money-heist-s2-4rb: 9 × "EPn" gofile sections, zero "Episode n" strings)
  // — the Episode-only pattern found no markers and collapsed the whole post
  // into the movies fallback entry (season hardcoded 1 → S2E1 never matched).
  const episodePattern = /\b(?:Episode|EP)\s*0*(\d{1,3})\b(?![^<]{0,6}Added)/gi;
  let patternMatch;
  while ((patternMatch = episodePattern.exec(content))) {
    if (patternMatch.index > downloadSectionOffset) episodeMarkers.push({ ep: parseInt(patternMatch[1], 10), at: patternMatch.index });
  }

  const byEpisode = (list) => {
    const map = {};
    if (episodeMarkers.length) {
      for (const item of list) {
        let currentEp = null;
        for (const marker of episodeMarkers) if (marker.at < item.at) currentEp = marker.ep;
        if (currentEp != null) (map[currentEp] = map[currentEp] || []).push([item.id || item.url, item.label]);
      }
    }
    return map;
  };
  const filesByEpisode = byEpisode(fileLinks);
  const hubcloudByEpisode = byEpisode(hubcloudLinks);
  const gdflixByEpisode = byEpisode(gdflixLinks);
  const mnmByEpisode = byEpisode(mnmcloudLinks);
  // Task 212: gofile ids follow the same positional episode mapping
  const gofileByEpisode = byEpisode(extractGofileLinksWithAt(content));

  const episodes = [];
  if (playLink) {
    let playData = null;
    try { playData = await fetchPlaylistData(playLink.id); } catch { }
    const playlistEpisodes = playData && playData.info ? parsePlaylistEpisodes(playData) : [];

    const hasExplicitEpisodes = playlistEpisodes.some((e) => /S\d{1,2}\s?E\d{1,3}/i.test(e.name));
    const usePlaylist = hasExplicitEpisodes || !Object.keys(filesByEpisode).length;

    if (usePlaylist) {
      playlistEpisodes.forEach((e) => {
        const hasSeasonEpTag = /S\d{1,2}\s?E\d{1,3}/i.test(e.name);
        episodes.push({
          season: hasSeasonEpTag ? e.season : season,
          episode: e.episode,
          name: e.name,
          ref: {
            p: playLink.id,
            k: e.key,
            q: e.quality,
            f: filesByEpisode[e.episode] || [],
            h: (hubcloudByEpisode[e.episode] || []),
            g: (gdflixByEpisode[e.episode] || []),
            m: (mnmByEpisode[e.episode] || []),
          },
        });
      });
      if (episodes.length === 1 && !Object.keys(filesByEpisode).length) {
        episodes[0].ref.f = fileLinks.map(({ id, label }) => [id, label]);
        episodes[0].ref.h = hubcloudLinks.map(({ url, label }) => [url, label]);
        episodes[0].ref.g = gdflixLinks.map(({ url, label }) => [url, label]);
        episodes[0].ref.m = mnmcloudLinks.map(({ url, label }) => [url, label]);
      }
    }
  }

  if (!episodes.length && Object.keys(filesByEpisode).length) {
    Object.keys(filesByEpisode).map(Number).sort((a, b) => a - b).forEach((episodeNum) =>
      episodes.push({
        season,
        episode: episodeNum,
        name: 'Episode ' + episodeNum,
        ref: { f: filesByEpisode[episodeNum], h: hubcloudByEpisode[episodeNum] || [], g: gdflixByEpisode[episodeNum] || [], m: mnmByEpisode[episodeNum] || [], go: gofileByEpisode[episodeNum] || [] },
      })
    );
  }
  // Task 212: a TV post can carry gofile-ONLY episode sections (no kmhd/file
  // links — money-heist-s2-4rb measured). Build entries from the episode
  // markers even when every link map above is empty, so per-episode gofile
  // ids ship.
  if (!episodes.length && episodeMarkers.length && gofileIds.length) {
    for (const marker of episodeMarkers) {
      episodes.push({
        season,
        episode: marker.ep,
        name: 'Episode ' + marker.ep,
        ref: { f: [], h: [], g: [], m: [], go: gofileByEpisode[marker.ep] || [] },
      });
    }
  }
  // No episode markers at all (movies): single card with every link family.
  if (!episodes.length && (fileLinks.length || hubcloudLinks.length || gdflixLinks.length || mnmcloudLinks.length || gofileIds.length)) {
    episodes.push({
      season: 1,
      episode: 1,
      name: title,
      ref: {
        f: fileLinks.map(({ id, label }) => [id, label]),
        h: hubcloudLinks.map(({ url, label }) => [url, label]),
        g: gdflixLinks.map(({ url, label }) => [url, label]),
        m: mnmcloudLinks.map(({ url, label }) => [url, label]),
        go: gofileIds,
      },
    });
  }
  return { episodes, gofileIds, markerCount: episodeMarkers.length };
}

// ─── main sweep ─────────────────────────────────────────────────────────────
async function streamsFromKmhdFile(fileId, labelOrQuality) {
  const quality = parseQuality(labelOrQuality);
  const linkId = await resolveTouchmeLink(fileId, 'hubdrive_res');
  if (!linkId) return [];
  // touchme returns a hubcloud page — ship it as a hub-page card
  // (HubExtractor resolves it server-side; the uploaded draft's own final
  // resolution picked dead pixeldrain links — measured 404).
  return [{ url: linkId, quality, _label: labelOrQuality || '', _hubPage: true }];
}

async function streamsFromMnmcloud(fileId, labelOrQuality) {
  const proxyUrl = await resolveMnmcloud(fileId);
  if (!proxyUrl) return [];
  return [{
    url: proxyUrl,
    quality: parseQuality(labelOrQuality) || '',
    _label: labelOrQuality || '',
    _hubPage: false,
    headers: { 'User-Agent': UA },
  }];
}

async function streamsFromGofile(fileId, labelOrQuality, hostUrl) {
  const direct = await resolveGofile(fileId, hostUrl);
  if (!direct) return [];
  return [{
    url: direct,
    quality: parseQuality(labelOrQuality) || '',
    _label: labelOrQuality || '',
    _hubPage: false,
    headers: { 'User-Agent': GOFILE_UA },
  }];
}

async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  // Task 255: preloaded.hostUrl = this addon's public origin — gofile store
  // finals need the /proxy+cookie wrap (players cannot send the accountToken
  // cookie the new store gate requires).
  const hostUrl = preloaded?.hostUrl || '';
  const t0 = Date.now();
  resetLog();
  try {
    if (mediaType === 'tv' && (season == null || episode == null)) return [];
    const remaining = () => SWEEP_DEADLINE_MS - (Date.now() - t0);
    if (remaining() < 3000) return [];

    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    const tmdbData = await fetchJson(`${TMDB_API}/${endpoint}/${tmdbId}?api_key=${TMDB_PRIMARY}`);
    if (!tmdbData) return [];
    const tmdbTitle = mediaType === 'tv'
      ? (tmdbData.name || tmdbData.original_name || '')
      : (tmdbData.title || tmdbData.original_title || '');
    if (!tmdbTitle) return [];
    const titleTokens = tokenizeTitle(tmdbTitle);

    const siteUrls = mediaType === 'tv' ? [ALNT_URL, BASE_URL] : [BASE_URL];
    for (const siteUrl of siteUrls) {
      if (remaining() < 3000) break;
      const searchQuery = (mediaType === 'tv' && season != null) ? `${tmdbTitle} Season ${season}` : tmdbTitle;
      let matchedItems = [];
      try {
        const items = await searchSite(siteUrl, searchQuery);
        matchedItems = items.filter((item) => {
          const tokens = tokenizeTitle(item.post_title || item.slug);
          return titleTokens.every((w) => tokens.some((t) => t.includes(w) || w.includes(t)));
        });
        if (!matchedItems.length && mediaType === 'tv') {
          const items2 = await searchSite(siteUrl, tmdbTitle);
          matchedItems = items2.filter((item) => {
            const tokens = tokenizeTitle(item.post_title || item.slug);
            return titleTokens.every((w) => tokens.some((t) => t.includes(w) || w.includes(t)));
          });
        }
      } catch { }
      if (!matchedItems.length) continue;

      let targetPost = matchedItems[0];
      if (mediaType === 'tv' && season != null) {
        const seasonPost = matchedItems.find((item) =>
          new RegExp(`season\\s*0*${season}\\b`, 'i').test(item.post_title || '') ||
          new RegExp(`-s0*${season}(?:-|$)`, 'i').test(item.slug || '')
        );
        if (seasonPost) targetPost = seasonPost;
      }

      const content = await fetchSlugContent(targetPost.slug, siteUrl);
      if (!content) continue;

      const rawTitle = (content.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i) || [])[1] || targetPost.post_title || targetPost.slug;
      const { episodes, gofileIds, markerCount } = await resolveEpisodeRefs(content, targetPost.slug, stripTags(rawTitle) + ' ' + targetPost.slug);

      let episodeRef = null;
      if (mediaType === 'tv') {
        const matched = episodes.find((e) => e.season === season && e.episode === episode);
        if (matched) episodeRef = matched.ref;
      } else if (episodes.length) {
        episodeRef = episodes[0].ref;
      }
      // Flat-list fallback ONLY when the post has no episode markers (movies
      // / single-file posts). With markers present the per-episode gofile map
      // is authoritative — overwriting it with the flat list would resolve
      // every requested episode to EP1's file.
      if (episodeRef && episodeRef.go == null) episodeRef.go = markerCount ? [] : gofileIds;
      // Task 216: the match/ref verdict is ALWAYS logged — a prod
      // /debug/source capture must explain a zero (which post matched, how
      // many episode markers, whether the requested S/E ref exists) instead
      // of shipping silence. KATDRAMA_DEBUG=1 keeps the verbose map line.
      if (!episodeRef) { console.error(`[katdrama] NO episodeRef S${season}E${episode} in ${targetPost.slug} (episodes=${episodes.length} markers=${markerCount})`); if (process.env.KATDRAMA_DEBUG) console.error(`[katdrama:dbg] map=${episodes.map((e) => e.season + 'x' + e.episode).slice(0, 12).join(',')}`); continue; }
      console.error(`[katdrama] match ${siteUrl.replace(/^https:\/\//, '')}/${targetPost.slug} S${season}E${episode} episodes=${episodes.length} goRefs=${(episodeRef.go || []).length} kmhd=${(episodeRef.f || []).length + ((episodeRef.k) ? 1 : 0)} hub=${(episodeRef.h || []).length}`);
      if (process.env.KATDRAMA_DEBUG) console.error(`[katdrama:dbg] map=${episodes.map((e) => e.season + 'x' + e.episode).slice(0, 12).join(',')} ref.go=${(episodeRef.go || []).length}`);

      const jobs = [];
      if (episodeRef.p && episodeRef.k) {
        jobs.push(streamsFromKmhdFile(episodeRef.k, episodeRef.q || ''));
      }
      for (const [id, label] of (episodeRef.f || []).slice(0, 6)) {
        jobs.push(streamsFromKmhdFile(id, label));
      }
      for (const [url, label] of (episodeRef.h || []).slice(0, 6)) {
        jobs.push(Promise.resolve([{ url, quality: parseQuality(label), _label: label || '', _hubPage: true }]));
      }
      for (const [url, label] of (episodeRef.g || []).slice(0, 6)) {
        jobs.push(Promise.resolve([{ url, quality: parseQuality(label), _label: label || '', _hubPage: true }]));
      }
      for (const [url, label] of (episodeRef.m || []).slice(0, 6)) {
        const idMatch = url.match(/mnmcloud\.fun\/files\/([A-Za-z0-9_-]+)/);
        if (idMatch) jobs.push(streamsFromMnmcloud(idMatch[1], label));
      }
      for (const go of (episodeRef.go || []).slice(0, 4)) {
        // byEpisode stores [id, label] pairs; the flat movies fallback stores
        // bare ids — accept both shapes
        const id = Array.isArray(go) ? go[0] : go;
        const label = Array.isArray(go) ? (go[1] || '') : '';
        if (id) jobs.push(streamsFromGofile(id, label, hostUrl));
      }

      const allStreams = (await Promise.all(jobs)).flat().filter(Boolean);
      // dedupe by URL; drop empty urls; NEVER ship pixeldrain finals (dead class)
      const seen = new Set();
      const streams = allStreams.filter((s) => {
        if (!s || !s.url || /pixeldrain/i.test(s.url)) return false;
        const key = s.url.split('?')[0];
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      streams.sort((a, b) => resWeight(b.quality) - resWeight(a.quality));
      return streams;
    }
    return [];
  } catch (e) {
    console.error(`[katdrama] sweep error: ${e?.message || e}`);
    return [];
  }
}

module.exports = {
  getStreams,
  // Task 254: shared with other scrapers (rogmovies/moviesmod) — the gofile
  // guest flow (mint/wt-sign/contents + Task 216 resilience + finals cache)
  // lives here; duplicating it would double the rate-limit pressure on
  // gofile's shared egress budget.
  resolveGofile,
  // test/probe hooks
  parseQuality,
  tokenizeTitle,
  getTransportLog: getLog,
};
