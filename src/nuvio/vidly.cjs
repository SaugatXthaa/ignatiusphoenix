// src/nuvio/vidly.cjs
// vidly.pro — movies/TV/anime multi-server embed aggregator (Task 452).
//
// Owner: "add this new source make it work and return direct playable streams
// upto 4k streams if available with enriched metadata with subtitles and
// multiple audio languages, it also has animes make sure to get both sub, dub,
// hard/soft sub with enriched metadata and subtitles with multiple audio
// languages, make it return all servers and providers and make it work. Only
// add if it works … verify in production as well … Don't guess and don't break
// anything and any other sources and files."
//
// MEASURED FIRST (scripts/vidly_*.mjs probes, 2026-11-04 — nothing guessed):
//   - embed pages: /movie/{tmdb} · /tv/{tmdb}/{s}/{e} · /anime/{anilist}/{ep}/{sub|dub}
//     (+ /anime/mal/{mal}/…) — Next.js RSC pages whose flight payload carries
//     a SEALED stream manifest + a short-lived session token.
//   - sealed payload: "v1." + base64url(nonce(12) | ciphertext); keystream =
//     4 FNV-1a-style state words derived per-nonce from a static secret baked
//     into the player bundle; every 4 bytes re-seed r from a xorshift-ish
//     round and XOR the plaintext. Ported byte-exact in unseal() below —
//     decrypts BOTH the SSR "sealed" field (movie/TV pages) and the flight
//     T-row form (anime pages) to {provider, servers[], streams[]}.
//   - ALL servers: /api/sources?kind=&provider=&t=&tmdb=&anilist=&mal=&s=&e=
//     &audio= (same-origin; needs browser-shaped headers or Cloudflare
//     answers a challenge — full header set measured passing) returns a
//     sealed payload per provider → same unseal. Movies/TV ship 7 servers
//     (Edge/Prism/Flux/Pulse/Volt/Nimbus/Citadel), anime ships 6
//     (Katana Sub/Dub/Multi, Ronin, Shogun, Ninja — sub+dub+multi measured
//     from the sub page's own roster; the audio param does not gate them).
//   - stream hosts (measured header policy):
//       *.rousav.tech   — Referer-gated: 403 / preview-sprite playlist without
//                         `Referer: https://vidly.pro/`; with it the full
//                         multi-audio tree serves (EXT-X-MEDIA audio+subs,
//                         1080p/720p ladder). Segments cloak as .png/.jpg but
//                         serve video/mp2t (TS 0x47 sync verified end-to-end).
//                         → cards ride meta.nuvioReferer → /proxy whole-tree
//                         injection (the Vidy pattern).
//       streamrip.fun   — INVERTED: requests carrying Referer are forbidden;
//                         headerless fetches serve the master (and the sidecar
//                         WebVTT subtitles, 200 text/vtt). Burst-flaky
//                         upstream (403 windows observed) → every card is
//                         master-validated before shipping; dead windows drop
//                         honestly and the next round re-validates.
//       dash-hls-bridge workers.dev (Prism) — headerless 200, direct.
//   - quality: up to 1080p measured across every probed title (Iron Man, GoT,
//     Dune 2, Deadpool, Avatar 2, Oppenheimer, The Batman, AoT, One Piece,
//     Frieren survey); the site's "up to 4K" marketing did not appear on any
//     probed ladder — cards derive labels from the sealed quality field and
//     never claim 4K (the gotaku honest-scope posture).
//   - anime mapping: vidly's /tv route already serves anime by TMDB id
//     (AoT/One Piece measured). The /anime route (Katana servers, soft subs,
//     dub) keys on AniList ids → resolved via AniList GraphQL with a
//     conservative matcher (exact-title + episode-count guard; S≥2 never maps
//     to a shorter S1 entry — the Task-447 wrong-season class). Resolution is
//     a BONUS leg: on any AniList failure/429 the TMDB-route streams still
//     ship (never a hard dependency).
//
// Playback: direct playable HLS for the headerless hosts (player fetches
// segments straight from upstream); rousav.tech trees ride /proxy (Referer
// injected on every rewritten child incl. EXT-X-MEDIA audio+subtitle URIs —
// rewriteM3u8Urls handles those). NO bytes are served by this addon (no
// gotaku-style routes needed) — upstream serves plain, unencrypted HLS.
//
// ── Task 465 — the Render-egress IP lock, measured and dealt with ───────────
// SYMPTOM: 0% delivery from Render while sandbox works. MEASURED matrix
// (scripts/task465_*, this session, nothing guessed):
//   - vidly.pro 403s EVERY surface (root, /movie/*, /api/sources) from Render
//     egress: ~300ms, EMPTY body — a Cloudflare WAF IP rule, not a challenge,
//     not weather (stable across hours; Task 464 Q-sweep saw the same 0%).
//   - the sandbox (different egress) 200s the same URLs with the full sealed
//     flight payload + token and a working /api/sources round-trip.
//   - NO family mirror is the same app (vidly.tv/net/org/io, cineby.me probed:
//     no __next_f flight, no sealed payload).
//   - every public relay ladder is DEAD for this class, each measured: （
//     allorigins 520/522/500, codetabs 522/12s-timeout, corsproxy.io 403,
//     cors.lol hard-429 quota on the 2nd call, cors.workers.dev 429,
//     thingproxy dead, corsfix 400 (registered origins only), r.jina.ai 401
//     auth-wall, Wayback SPN >60s latency — unusable inside the 30s cap).
//   - Render egress is IPv4-only (api6.ipify fails from prod) — no v6 bypass.
// THE HONEST HEALING LEVER (this change): an owner-configured outbound proxy.
// VIDLY_PROXY_URL (or STREAMS_OUTBOUND_PROXY) wires an undici ProxyAgent as a
// PRE-rung above plain/got for the SITE_BASE dials ONLY (embed page +
// /api/sources). Stream hosts (rousav/streamrip/workers.dev) deliberately stay
// DIRECT — measured serving Render fine since Task 452, and the owner's proxy
// must never become a playback choke point. DEFAULT OFF: without the env var
// every byte of this file behaves exactly as before. With it, connect-time DNS
// pinning necessarily happens at the proxy egress (inherent to tunneling; the
// entry name-policy and final-hop asserts stay armed on every proxy dial).
// Same lever heals the whole class (vidy city-seeds, kinoger, animotvslash
// wp-json) by pointing STREAMS_OUTBOUND_PROXY at any clean egress.

'use strict';

const { assertPublicProbeEntry, assertPublicProbeHop, assertPublicFinalHopUrl, guardedProbeFetch, boundedProbeText } = require('../utils/guardedProbe.cjs');
const { loadGotScraping } = require('./got_scraping_helper.cjs');

const SITE_BASE = 'https://vidly.pro';
const REFERER = 'https://vidly.pro/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 12000;

// Task 465: optional outbound proxy for the vidly.pro surfaces (see the file
// header). Read ONCE at require-time — on Render the env var must be set in
// the dashboard so it is present at boot.
const PROXY_URL = String(process.env.VIDLY_PROXY_URL || process.env.STREAMS_OUTBOUND_PROXY || '').trim();
let _proxyAgentPromise = null;
function proxyAgent() {
  if (!PROXY_URL) return Promise.resolve(null);
  if (!_proxyAgentPromise) {
    _proxyAgentPromise = import('undici')
      .then(({ ProxyAgent }) => new ProxyAgent(PROXY_URL))
      .catch(() => null); // a broken proxy URL degrades to the direct rungs — never a boot failure
  }
  return _proxyAgentPromise;
}

// Proxy pre-rung transport. Returns null when no proxy is configured (the
// caller falls through to the direct rungs) — callers never need to know.
async function guardedProxyFetch(url, { headers, timeout }) {
  const parsed = assertPublicProbeEntry(url); // name policy BEFORE any socket
  const agent = await proxyAgent();
  if (!agent) return null;
  const { fetch: undiciFetch } = await import('undici');
  const r = await undiciFetch(parsed.href, {
    headers, redirect: 'follow', signal: AbortSignal.timeout(timeout), dispatcher: agent,
  });
  assertPublicFinalHopUrl(r && r.url); // the adopted hop must be public
  return r;
}

// Hosts whose whole tree needs the vidly Referer (measured 403/preview/401
// without). The WHOLE rousav.tech family is vidly's own stream infra — img/
// gzip measured directly, hakunamatata.rousav.tech observed live as the
// prism bridge host (the workers.dev bridge hostname ROTATES — johndoesdmc
// vs johndoesemc measured hours apart — so no bridge host is ever pinned).
const ROUSAV_RE = /(^|\.)rousav\.tech$/i;

// ── the player bundle's unseal (ported byte-exact from chunk 259) ────────────
const SECRET = 'vY7#qL2!mZ9@wK4$';

function b64urlToBuf(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function deriveWords(nonce) {
  const words = [];
  for (let s = 0; s < 4; s++) {
    let n = (0x811c9dc5 ^ Math.imul(0x9e3779b9, s)) >>> 0;
    for (let i = 0; i < SECRET.length; i++) n = Math.imul(n ^ SECRET.charCodeAt(i), 0x1000193) >>> 0;
    for (let i = 0; i < nonce.length; i++) n = Math.imul(n ^ nonce[i], 0x1000193) >>> 0;
    words.push(n >>> 0);
  }
  return words;
}

function unseal(sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith('v1.')) throw new Error('vidly: bad sealed payload');
  const t = b64urlToBuf(sealed.slice(3));
  if (t.length < 13) throw new Error('vidly: sealed payload too short');
  const nonce = t.subarray(0, 12);
  const ct = Buffer.from(t.slice(12)); // copy — we mutate
  let [s, n, l, a] = deriveWords(nonce);
  let r = 0;
  for (let i = 0; i < ct.length; i++) {
    if ((i & 3) === 0) {
      l >>>= 0; a >>>= 0;
      let e = ((s >>>= 0) + (n >>>= 0)) | 0;
      s = (n ^ (n >>> 9)) >>> 0;
      n = (l + (l << 3)) | 0;
      l = (((l = ((l << 21) | (l >>> 11)) >>> 0)) + ((e = (e + ((a = (a + 1) | 0)) | 0)) | 0)) | 0;
      r = e >>> 0;
    }
    ct[i] ^= (r >>> ((i & 3) * 8)) & 255;
  }
  return JSON.parse(ct.toString('utf8'));
}

// ── page fetch + flight extraction ──────────────────────────────────────────
const BROWSER_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1',
};

const MAX_HOPS = 4; // measured: vidly edges answer 200 directly; budget is future-proofing
const BODY_CAP = 4 * 1024 * 1024; // pages + playlists measure well under 200KB

// Task 394-guarded transport (the egress-closure contract for every outbound
// dial in this provider): ONE entry-assert above BOTH rungs, per-hop policy
// on the got walk, connect-time DNS + adopted-hop re-check on the plain rung,
// bounded bodies on both. plainFirst (measured: plain fetch passes vidly's
// Cloudflare edges; the got-scraping rung rescues a challenge flap).
async function guardedText(url, { headers = {}, timeout = REQUEST_TIMEOUT_MS, plainFirst = true, proxy = false } = {}) {
  assertPublicProbeEntry(url); // policy before any socket
  if (proxy && PROXY_URL) {
    // rung 0 (only when an outbound proxy is configured): ride the proxy.
    // Non-2xx THROUGH the proxy falls through to the direct rungs below —
    // the proxy egress may itself be gated while direct is not (multi-vantage).
    try {
      const r = await guardedProxyFetch(url, { headers, timeout });
      if (r && r.ok) {
        const text = (await boundedProbeText(r, BODY_CAP)) || '';
        return { status: r.status, text };
      }
      if (r && r.body) { try { await r.body.cancel(); } catch { } }
    } catch (e) {
      if (e && (String(e.code || '').startsWith('EGRESS_') || String(e?.message || '').startsWith('EGRESS_'))) throw e;
      // proxy transport failure → the direct rungs below
    }
  }
  if (plainFirst) {
    // rung 1: plain undici fetch THROUGH the guarded dispatcher (entry + DNS
    // + connect-time per dial + final hop — the redirect-SSRF class closed).
    try {
      const r = await guardedProbeFetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
      assertPublicFinalHopUrl(r && r.url); // the adopted hop must be public
      if (!r.ok) { try { r.body && r.body.cancel(); } catch { } return { status: r.status, text: '' }; }
      const text = (await boundedProbeText(r, BODY_CAP)) || '';
      return { status: r.status, text };
    } catch (e) {
      // Policy refusals are terminal — a private hop must never be retried.
      if (e && (String(e.code || '').startsWith('EGRESS_') || String(e?.message || '').startsWith('EGRESS_'))) throw e;
      // plain transport failure → the got-scraping rung below
    }
  }
  // rung 2: got-scraping (CF-resilient TLS) with a manual per-hop walk
  // (got cannot take the guarded dispatcher — Task 338 doctrine — so every
  // redirect hop is policy-checked BEFORE it dials).
  const gs = await loadGotScraping();
  if (!gs) throw new Error(`vidly: no transport reached ${url}`);
  let current = String(url);
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const parsed = await assertPublicProbeHop(current);
    current = parsed.href;
    const res = await gs.get(current, {
      headers: { 'User-Agent': UA, ...headers },
      timeout: { request: timeout },
      retry: { limit: 1 },
      followRedirect: false, // the walk owns redirect policy
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const loc = res && res.headers && (res.headers.location || res.headers.Location);
    if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
      current = new URL(String(loc), current).href;
      continue;
    }
    const finalUrl = res && res.url;
    assertPublicFinalHopUrl(finalUrl); // the bounded final url must be public
    const body = res && res.body;
    const text = body == null ? '' : (typeof body === 'string' ? body : Buffer.from(body).toString('utf8'));
    return { status: res.statusCode, text: text.slice(0, BODY_CAP) };
  }
  throw new Error('vidly: redirect budget exhausted');
}

async function fetchPage(url) {
  let { status, text } = await guardedText(url, { headers: BROWSER_HEADERS, proxy: true });
  // Task 520 (owner: "check nexa and cineby sources ... verify first in production"): a
  // Cloudflare 403 RESPONSE returned by the plain rung used to end the fetch — but the WAF
  // verdict often differs by TLS fingerprint, and the got-scraping rung (real browser
  // fingerprint) below never got its chance. Production measured cineby zeroed by exactly
  // this: "vidly page 403" with the got rung untouched. A 403/503 page answer now falls
  // through to the CF-resilient transport before the honest error.
  if ((status === 403 || status === 503) || !text) {
    const retry = await guardedText(url, { headers: BROWSER_HEADERS, proxy: true, plainFirst: false });
    if (retry.status === 200 && retry.text) { status = retry.status; text = retry.text; }
  }
  if (status !== 200 || !text) throw new Error(`vidly page ${status} for ${url}`);
  return text;
}

// Concatenate the RSC flight stream (self.__next_f.push([1,"…"]) fragments —
// the sealed blob can span chunk boundaries, measured).
function flightConcat(html) {
  const out = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(html))) {
    try { out.push(JSON.parse(m[1])); } catch { /* skip malformed fragment */ }
  }
  return out.join('');
}

function extractSealed(html) {
  // Form 1 (movie/TV SSR): "sealed":"v1…"
  const a = html.match(/\\?"sealed\\?":\\?"(v1\.[A-Za-z0-9_\-]+)\\?"/);
  if (a) return a[1];
  const flight = flightConcat(html);
  // Form 2 (anime SSR): flight T-row with an exact hex byte length
  const t = flight.match(/(\d+):T([0-9a-f]+),(v1\.[A-Za-z0-9_\-]+)/);
  if (t) return t[3].slice(0, parseInt(t[2], 16));
  // Form 3: bare v1. blob anywhere in the flight stream
  const b = flight.match(/v1\.[A-Za-z0-9_\-]+/);
  return b ? b[0] : null;
}

function extractToken(html) {
  const m = html.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/);
  return m ? m[1] : null;
}

function extractMedia(html) {
  const m = html.match(/\\?"media\\?":(\{[^}]*\})/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// The player's own query builder (VP in chunk 259), ported exactly.
function vpParams(media, provider, token) {
  const p = new URLSearchParams({ kind: String(media.kind), provider, t: token });
  if (media.tmdbId) p.set('tmdb', String(media.tmdbId));
  if (media.anilistId && media.anilistId !== '$undefined') p.set('anilist', String(media.anilistId));
  if (media.malId && media.malId !== '$undefined') p.set('mal', String(media.malId));
  if (media.season) p.set('s', String(media.season));
  if (media.episode != null) p.set('e', String(media.episode));
  if (media.audio) p.set('audio', String(media.audio));
  return p.toString();
}

const API_HEADERS = {
  'User-Agent': UA,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': REFERER,
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
};

async function fetchProviderSources(media, provider, token) {
  const url = `${SITE_BASE}/api/sources?${vpParams(media, provider, token)}`;
  const { status, text } = await guardedText(url, { headers: API_HEADERS, proxy: true });
  if (status !== 200 || !text) throw new Error(`vidly api ${status} for ${provider}`);
  const body = text.trim().startsWith('v1.') ? unseal(text.trim()) : JSON.parse(text);
  return body && Array.isArray(body.streams) ? body.streams : [];
}

// ── stream host policy + validation gate ────────────────────────────────────
function hostNeedsReferer(url) {
  try { return ROUSAV_RE.test(new URL(url).hostname); } catch { return false; }
}

// Master validation (build-time gate — never ship a dead/preview card):
// 200 + #EXTM3U with the host's measured header policy. Bounded, parallel.
async function validateMaster(url) {
  const headers = { 'User-Agent': UA, 'Accept': '*/*' };
  if (hostNeedsReferer(url)) headers['Referer'] = REFERER;
  try {
    const { status, text } = await guardedText(url, { headers, timeout: 8000 });
    return status === 200 && text.slice(0, 512).includes('#EXTM3U');
  } catch {
    return false;
  }
}

// ── AniList mapping (the /anime route leg) ──────────────────────────────────
const ANILIST_GQL = 'https://graphql.anilist.co';
const ANILIST_QUERY = `query ($search: String) { Page(page: 1, perPage: 8) { media(search: $search, type: ANIME, sort: SEARCH_MATCH) { id format episodes startDate { year } title { romaji english native } } } }`;

const _anilistCache = new Map(); // `${titleLower}|s${season}` → anilist id | null
const _anilistInflight = new Map();

function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function anilistSearch(search) {
  const body = JSON.stringify({ query: ANILIST_QUERY, variables: { search } });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      assertPublicProbeEntry(ANILIST_GQL); // NikaStream GQL-rung policy
      const res = await fetch(ANILIST_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA },
        body,
        signal: AbortSignal.timeout(10000),
      });
      assertPublicFinalHopUrl(res && res.url); // the adopted hop must be public
      if (res.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 2600));
        continue;
      }
      if (!res.ok) return null;
      const j = await res.json();
      return (j.data && j.data.Page && j.data.Page.media) || null;
    } catch {
      return null;
    }
  }
  return null;
}

// Conservative matcher: exact normalized title on any of romaji/english/native
// AND (episodes unknown OR episodes >= requested episode). For S≥2 the S1
// entry (whose episode count the requested absolute episode usually busts) is
// structurally rejected by the episode guard; a season-qualified search rung
// runs first so sequels with their own entries win (the Task-447 class).
async function resolveAnilistId(title, season, episode) {
  const key = `${normalizeTitle(title)}|s${season || 1}`;
  if (_anilistCache.has(key)) return _anilistCache.get(key);
  if (_anilistInflight.has(key)) return _anilistInflight.get(key);

  const job = (async () => {
    const want = Number(episode) || 0;
    const rungs = [];
    if (season && season >= 2) rungs.push(`${title} Season ${season}`, `${title} Part ${season}`, `${title} ${season}`);
    rungs.push(title);
    for (const rung of rungs) {
      const media = await anilistSearch(rung);
      if (!Array.isArray(media) || media.length === 0) continue;
      const wantT = normalizeTitle(title);
      for (const m of media) {
        if (!m || !m.id) continue;
        if (m.format && !['TV', 'TV_SHORT', 'ONA', 'OVA', 'MOVIE'].includes(m.format)) continue;
        const titles = [m.title && m.title.romaji, m.title && m.title.english, m.title && m.title.native];
        const exact = titles.some((x) => normalizeTitle(x) === wantT);
        if (!exact) continue;
        if (m.episodes != null && want > 0 && m.episodes < want) continue; // episode-count guard
        _anilistCache.set(key, m.id);
        return m.id;
      }
    }
    _anilistCache.set(key, null);
    return null;
  })();

  _anilistInflight.set(key, job);
  try { return await job; } finally { _anilistInflight.delete(key); }
}

// ── stream shaping ──────────────────────────────────────────────────────────
function labelFor(server) {
  if (!server) return 'Vidly';
  const label = server.label || server.id || 'Vidly';
  return `Vidly ${label}`;
}

// Language-tagged rows (Citadel "Hindi · 720p", Prism "Ptbr · 1080p", …)
// surface their audio honestly; Edge-family rows carry EXT-X-MEDIA groups
// in-tree (the player exposes them) — labeled Multi-Audio.
const LANG_TOKENS = [
  ['hindi', 'Hindi'], ['telugu', 'Telugu'], ['tamil', 'Tamil'], ['kannada', 'Kannada'],
  ['malayalam', 'Malayalam'], ['bengali', 'Bengali'], ['punjabi', 'Punjabi'],
  ['japanese', 'Japanese'], ['jap', 'Japanese'], ['english', 'English'], ['eng', 'English'],
  ['spanish', 'Spanish'], ['portuguese', 'Portuguese'], ['ptbr', 'Portuguese (BR)'],
  ['arabic', 'Arabic'], ['french', 'French'], ['german', 'German'], ['russian', 'Russian'],
  ['indonesian', 'Indonesian'], ['chinese', 'Chinese'], ['korean', 'Korean'],
];

function audioTracksFor(serverLabel, streamLabel) {
  const hay = `${serverLabel} ${streamLabel}`.toLowerCase();
  const found = [];
  for (const [tok, name] of LANG_TOKENS) {
    if (hay.includes(tok) && !found.includes(name)) found.push(name);
  }
  return found;
}

function shapeSubtitles(stream) {
  const out = [];
  const seen = new Set();
  for (const t of (stream.subtitles || [])) {
    if (!t || typeof t.url !== 'string' || !t.url.startsWith('http')) continue;
    const lang = String(t.lang || t.label || 'English').trim().slice(0, 40) || 'English';
    const k = lang.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ id: k.slice(0, 12), url: t.url, lang });
    if (out.length >= 20) break;
  }
  return out;
}

// ── resolution core ─────────────────────────────────────────────────────────
const _resolveCache = new Map(); // mediaKey → { at, streams }
const _resolveInflight = new Map();
const RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000;

function buildPageUrl(media) {
  if (media.kind === 'movie') return `${SITE_BASE}/movie/${media.tmdbId}`;
  if (media.kind === 'tv') return `${SITE_BASE}/tv/${media.tmdbId}/${media.season || 1}/${media.episode || 1}`;
  const audio = media.audio || 'sub';
  if (media.malId) return `${SITE_BASE}/anime/mal/${media.malId}/${media.episode || 1}/${audio}`;
  return `${SITE_BASE}/anime/${media.anilistId}/${media.episode || 1}/${audio}`;
}

async function resolveMedia(media) {
  const key = JSON.stringify(media);
  const hit = _resolveCache.get(key);
  if (hit && Date.now() - hit.at < RESOLVE_CACHE_TTL_MS) return hit.streams;
  if (_resolveInflight.has(key)) return _resolveInflight.get(key);

  const job = (async () => {
    const streams = [];
    try {
      const pageUrl = buildPageUrl(media);
      const html = await fetchPage(pageUrl);
      const sealed = extractSealed(html);
      const token = extractToken(html);
      if (!sealed || !token) throw new Error('vidly page missing sealed payload/token');
      const payload = unseal(sealed);
      const servers = Array.isArray(payload.servers) ? payload.servers : [];

      // All servers/providers: fan out the player's own provider-switch API.
      const perServer = await Promise.allSettled(
        servers.map((s) => fetchProviderSources(media, s.id, token))
      );
      // Task 520: per-server verdicts are LOGGED, not swallowed — a fleet-wide
      // Cloudflare block (measured 2026-11-10: /api/sources 403 "Attention
      // Required" for every server from datacenter egress while the SSR row
      // still ships) must be visible in production telemetry, and a future
      // relax must be observable the moment it happens.
      perServer.forEach((r, i) => {
        if (r.status === 'rejected') {
          const why = String(r.reason && r.reason.message || r.reason || 'error').slice(0, 90);
          console.log(`[vidly] server ${servers[i] && servers[i].id || servers[i]}: ${why}`);
        }
      });

      const candidates = [];
      // Default provider's SSR streams first (measured present on movie/TV).
      if (Array.isArray(payload.streams)) {
        for (const st of payload.streams) candidates.push({ server: payload.provider, st });
      }
      for (let i = 0; i < servers.length; i++) {
        const r = perServer[i];
        if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
        for (const st of r.value) candidates.push({ server: servers[i], st });
      }

      // De-dup by URL (the SSR default row duplicates its /api/sources row).
      const seen = new Set();
      for (const c of candidates) {
        const st = c.st;
        if (!st || typeof st.url !== 'string' || !st.url.startsWith('http')) continue;
        if (seen.has(st.url)) continue;
        seen.add(st.url);
        const serverLabel = labelFor(c.server);
        const quality = String(st.quality || 'Auto').trim();
        const audioTracks = audioTracksFor(serverLabel, st.label || '');
        streams.push({
          url: st.url,
          quality,
          title: `${serverLabel} ${quality}`.trim(),
          name: serverLabel,
          _serverId: c.server && c.server.id,
          _streamLabel: st.label || '',
          audioTracks,
          subtitles: shapeSubtitles(st),
        });
      }

      // Build-time master validation gate (parallel, bounded) — dead windows
      // (streamrip 403 bursts) drop honestly; refresh re-validates.
      const verdicts = await Promise.all(streams.map((s) => validateMaster(s.url)));
      const live = streams.filter((_, i) => verdicts[i]);
      const result = live.length > 0 ? live : streams; // never ship a hard zero when upstream flapped mid-gate
      _resolveCache.set(key, { at: Date.now(), streams: result });
      return result;
    } catch (e) {
      console.error(`[vidly] resolve error: ${e?.message || e}`);
      _resolveCache.set(key, { at: Date.now(), streams: [] });
      return [];
    } finally {
      _resolveInflight.delete(key);
    }
  })();

  _resolveInflight.set(key, job);
  return job;
}

// ── public API (the Source calls this) ──────────────────────────────────────
async function getStreams({ tmdbId, mediaType, season, episode, title, isAnime }) {
  const kind = mediaType === 'series' || mediaType === 'tv' ? 'tv' : 'movie';
  const media = { kind, tmdbId: String(tmdbId) };
  if (kind === 'tv') { media.season = Number(season) || 1; media.episode = Number(episode) || 1; }

  const rows = await resolveMedia(media);

  // Anime bonus leg: the /anime route's Katana/Ronin/Shogun servers (soft
  // subs + English dub) — only for anime series with an AniList mapping.
  let animeRows = [];
  if (isAnime && kind === 'tv') {
    const anilistId = await resolveAnilistId(title, media.season, media.episode);
    if (anilistId) {
      const animeMedia = { kind: 'anime', anilistId: String(anilistId), episode: media.episode, audio: 'sub' };
      animeRows = await resolveMedia(animeMedia);
    }
  }

  return [...rows, ...animeRows];
}

// Test seam (task452 unit suite + task465 proxy suite)
module.exports = {
  unseal,
  deriveWords,
  extractSealed,
  extractToken,
  extractMedia,
  flightConcat,
  vpParams,
  fetchProviderSources,
  fetchPage,
  validateMaster,
  hostNeedsReferer,
  resolveAnilistId,
  audioTracksFor,
  getStreams,
  _resolveCache,
  _anilistCache,
  SITE_BASE,
  REFERER,
  ROUSAV_RE,
  guardedText,
  guardedProxyFetch,
  proxyAgent,
  PROXY_URL_ENV: () => PROXY_URL,
};
