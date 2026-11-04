// src/nuvio/nekowatch.cjs
// nekowatch.xyz — anime aggregator over 14 site-declared providers, resolved
// through the site's own SIGNED /proxy/hls gateway (Task 455, owner: "add
// this new source make it work and return direct playable streams upto 4k
// streams if available with enriched metadata with subtitles and make sure to
// get both sub, dub, hard/soft sub with enriched metadata and subtitles with
// multiple audio languages, make it return all the servers and all the
// providers and make it work, playable. Only add if it works, do everything
// to make it work. Do verify in production as well, make it return for users
// in render as well. Don't guess and don't break anything and any other
// sources and files. https://nekowatch.xyz/").
//
// UPSTREAM MEASURED LIVE BEFORE A LINE OF ADAPTER CODE (2026-11-04, datacenter
// sandbox, plain curl + browser-shaped probes — every claim below is a
// measurement, not a guess):
//
//   SITE SHAPE: Vite SPA (assets/index-*.js); data layer in lazy route
//   chunks. The watch chunk (assets/watchApi-*.js) documents the contract:
//     - EVERY API request carries `X-Requested-With: NekoWatch` (the site's
//       own fetch wrapper; absence → 403 {"error":"request_origin_required"})
//     - resolve adds `X-Neko-Provider-Purpose: playback`
//   IDs: nekowatch numeric ids ARE AniList media ids (measured: 1 = Cowboy
//   Bebop, 21 = One Piece — both resolve and both match AniList).
//
//   ENDPOINTS (all measured 200 with the header above):
//     - search    GET /api/anime/search?q=<t>
//         → {items: [{id, title, titles[], seasonYear, format, episodes,
//                     status, coverImage(anilist CDN), averageScore…}]}
//     - resolve   GET /api/anime/watch/{slug}/{nekoId}/{sub|dub}/{slug}-{n}
//         → {ok, provider, animeId, episode, audio,
//            streams: [{url, kind: "hls"|"file"|"embed", quality, label,
//                       referer, headers}],
//            subtitles: [{url, label, lang, default}],   (proxied .ass/.vtt)
//            skipSegments: [{type: intro|outro, start, end}]}
//       Episode numbers are DIRECTLY CONSTRUCTIBLE — E500 of One Piece
//       resolved with zero listing calls (measured); a nonexistent episode
//       answers error 502 (honest skip).
//     - episodes  GET /api/anime/episodes/{slug}/{slug}/…/{nekoId}?map=false
//         → per-provider {meta: {matchScore?, identity?, title…},
//                         episodes: {sub: […], dub: […]}}
//       (5.97MB for 1180-ep One Piece over 5 providers — used ONLY as the
//       fuzzy-provider gate, cached 24h; the exact class never pays it.)
//
//   PROVIDER ROSTER (the site's own bundle config pE, 14 keys; measured
//   resolution state on One Piece E1 + Cowboy Bebop E1):
//     - konbanwa  (reanime  "Konbanwa")  EXACT  — AniList-native (no
//       matchScore, animeId slug) → direct resolve. HLS master
//       (fetch8.flixcloud.cc) 1440x1080+854x480 ladder, EXT-X-MEDIA
//       TYPE=AUDIO Native+English (multi-audio in-tree), 5-6 soft-sub
//       sidecars (.ass), skipSegments intro+outro measured.
//     - konichiwa (anikoto  "Konichiwa") EXACT  — meta identity
//       "anilist-exact" → direct resolve. HLS master (fetch.nexabloom.top
//       via their proxy), real WEBVTT sidecars (mysubsplay.com), 2 subs +
//       skipSegments measured on both probed titles.
//     - arigato   (animegg  "Arigato")   FUZZY — meta carries matchScore
//       (0.844 on One Piece = matched the 2000 MOVIE for a series request —
//       the wrong-title class measured live) → resolve ONLY behind the
//       episodes-gate (matchScore ≥ 0.99 AND the episode number exists for
//       the audio). File-kind mp4 measured 206 video/mp4 through the relay.
//     - yoru      (animenosub "Yoru")    FUZZY — matchScore 1 measured, 1180
//       sub / 0 dub on OP; resolve gated the same way. STREAM MEASURED DEAD
//       from datacenter egress (their upstream 403s the gateway relay
//       consistently — ref-policy class; fresh tokens included): stays in the
//       roster (bounded cost, self-heals if their policy changes) and the
//       master-validation gate drops it honestly.
//     - ramen     (kaa       "Ramen")    FUZZY — matchScore 1, 1198 sub+dub
//       (the dub bonus server); resolve gated the same way. MEASURED 502
//       through the relay at re-verification (their krussdomi CDN refusing
//       the relay) — same honest-drop posture; konbanwa's OWN dub leg measured
//       playable the same minute, so dub stays live regardless.
//     - Skipped honestly (measured): origin/nekowatch-origin (404 on probed
//       titles), komorebi/miruro (409 — manual-unlock class), kudasai/sora/
//       tsuki (502 at probe), neko/mkissa (403 provider block), nami/
//       aniwaves + yozora/anipm + animeonsen (site itself marks
//       playback:false).
//
//   GATEWAY: every stream url is `/proxy/hls?url=<upstream>&exp=<ts>&sig=…&
//   ref=…&ctx=…` — the site's own signed relay. MEASURED: bare-UA requests
//   serve master (200 m3u8) → variant (200 m3u8, root-relative children WITH
//   full query strings) → segment (206 video/mp2t, TS 0x47 sync verified at
//   0/188) with NO Referer/Origin/cookie. CORS is LOCKED to nekowatch.xyz
//   though (ACAO: https://nekowatch.xyz measured on the master) → web
//   players cannot fetch direct → every card rides OUR /proxy whole-tree
//   injection (meta.nuvioForceHls → /proxy?...&forceHls=1; rewriteM3u8Urls
//   resolves the root-relative children against nekowatch.xyz and re-wraps
//   them, propagating the params — the vidly rousav tree shape).
//   JWT client_ip is minted at RESOLVE time for the site's own relay chain
//   (their player rides the same path) — our requests land on the same
//   signed URLs and measured 200/206 end-to-end.
//
//   SUBTITLES: soft subs only (no hardsub variant exists upstream — the
//   hard/soft face maps to the sub/dub server split, honestly labeled).
//   MEASURED payload: konbanwa sidecars answer text/vtt with real WEBVTT
//   bytes (One Piece E1 dialogue), konichiwa ships WEBVTT (mysubsplay) —
//   tracks ride /proxy?subsan=1 (format-tolerant: VTT/SRT sanitized, unknown
//   classes pass through byte-identical, so a future .ass upstream is safe).
//   `lang: "subtitle"` rows are THUMBNAIL SPRITES, not subtitles (measured)
//   — filtered.
//
//   QUALITY: 1440x1080 + 854x480 ladders measured (1080p-class). NO 2160p
//   anywhere → the source never claims 4K; labels derive from the measured
//   master RESOLUTION line.
//
//   TRANSPORT (Task-394 doctrine): ONE entry-assert above every upstream
//   rung + final-hop checks + bounded bodies on every response class; the
//   master validation gate (≤512KB, #EXTM3U + variant + audio-group sniff)
//   doubles as the quality/multi-audio detector so a card ships only when
//   its tree measured playable THIS minute (dead windows drop; refresh
//   re-validates).

'use strict';

const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs');
const { assertPublicFinalHopUrl, makeGuardedLookup } = require('../utils/egress-guard.cjs');

const SITE = 'https://nekowatch.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE_HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json',
  // The site's own fetch wrapper sends this on EVERY API call — without it
  // the backend answers 403 {"error":"request_origin_required"} (measured).
  'X-Requested-With': 'NekoWatch',
};
const RESOLVE_HEADERS = { ...BASE_HEADERS, 'X-Neko-Provider-Purpose': 'playback' };

// Provider roster (site's own config; measured resolution state — see header).
//   cls 'exact'  = AniList-identity provider → direct resolve, no gate call.
//   cls 'fuzzy'  = matchScore-bearing matcher → episodes-gate REQUIRED.
// `prov` = the provider NAME the site's own back end uses: the /resolve
// responses carry it (measured: konbanwa→reanime, konichiwa→anikoto,
// arigato→animegg, yoru→animenosub, ramen→kaa) AND the /episodes gate JSON is
// KEYED BY IT (measured: /api/anime/episodes/arigato/yoru/ramen/{id} answers
// {animegg:…, animenosub:…, kaa:…} — slugs in the path, provider names in the
// body). Reading the gate by slug (the original draft's bug) silently gates
// the whole fuzzy class OFF — fail-closed, but a silent capability loss.
const PROVIDERS = [
  { key: 'konbanwa', label: 'Konbanwa', prov: 'reanime', cls: 'exact' },
  { key: 'konichiwa', label: 'Konichiwa', prov: 'anikoto', cls: 'exact' },
  { key: 'arigato', label: 'Arigato', prov: 'animegg', cls: 'fuzzy' },
  { key: 'yoru', label: 'Yoru', prov: 'animenosub', cls: 'fuzzy' },
  { key: 'ramen', label: 'Ramen', prov: 'kaa', cls: 'fuzzy' },
];
const GATE_SLUGS = PROVIDERS.filter((p) => p.cls === 'fuzzy').map((p) => p.key).join('/');

const SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000;
const ABS_OFFSET_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
// Body ceilings per response class (bounded bodies — rung doctrine).
const BODY_CAP = { search: 1 * 1024 * 1024, gate: 8 * 1024 * 1024, resolve: 2 * 1024 * 1024, master: 512 * 1024, probe: 64 * 1024 };
const TMDB_PRIMARY = process.env.TMDB_PRIMARY_KEY || process.env.TMDB_API_KEY || '439c478a771f35c05022f9feabcca01c';

// ── caches (single-flight everywhere) ───────────────────────────────────────
const _searchCache = new Map();   // `${titleLower}|s${season}` → nekoId | null
const _searchInflight = new Map();
const _gateCache = new Map();     // nekoId → { at, gate }
const _gateInflight = new Map();
const _resolveCache = new Map();  // `${slug}|${nekoId}|${audio}|${n}` → { at, data }
const _resolveInflight = new Map();
const _absCache = new Map();      // tmdb show id → { at, offsets: {season: absoluteBase} }

// ── connection-pinned relay dispatcher (Task 459) ──────────────────────────
// The site's signed /proxy/hls relay binds the signature to the RESOLVER's
// egress IP (Task 455/456 measured; re-measured live this session: the SAME
// signed url is 200 from this process and 403 invalid_hls_signature from a
// different network). Render assigns outbound IPs per connection, so mint
// and replay must share ONE TCP connection — an established flow keeps its
// NAT egress IP for its lifetime. A connections:1 Agent makes EVERY nekowatch
// dial (adapter resolve/validation AND the /proxy replay in index.js) ride a
// single persistent connection → the replay validates. The /proxy side's
// 403 self-heal (remintNekoRung, below) covers connection churn: on
// invalid_hls_signature it re-mints a fresh tree ON the current connection
// and serves the requested rung from it. Same guard class as the shared
// guardedDispatcher (private-IP resolution refused at connect time).
let _nekoDispatcherPromise = null;
async function getRelayDispatcher() {
  if (!_nekoDispatcherPromise) {
    _nekoDispatcherPromise = Promise.all([import('undici'), import('node:dns')])
      .then(([{ Agent }, dnsMod]) => new Agent({
        connections: 1, pipelining: 1,
        keepAliveTimeout: 40_000, keepAliveMaxTimeout: 240_000,
        connect: { lookup: makeGuardedLookup(dnsMod) },
      }))
      .catch(() => undefined);
  }
  return _nekoDispatcherPromise;
}

// ── guarded fetch primitives ────────────────────────────────────────────────
// ONE entry-assert per network rung + bounded body + timeout. Every upstream
// dial in this module rides this (Task-390 parity: the guard sits ABOVE the
// rung, never inside it). Task 459: nekowatch.xyz dials ride the PINNED
// connections:1 dispatcher (signature↔egress-IP binding above); every other
// host keeps the plain global fetch — byte-identical to the pre-459 shape.
async function guardedText(url, { headers = {}, cap = BODY_CAP.resolve, timeoutMs = 9000 } = {}) {
  const u = new URL(url);
  assertPublicProbeEntry(u.href);
  let res;
  if (u.hostname === 'nekowatch.xyz') {
    const dispatcher = await getRelayDispatcher();
    const { fetch: undiciFetch } = await import('undici');
    res = dispatcher
      ? await undiciFetch(u, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow', dispatcher })
      : await fetch(u, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  } else {
    res = await fetch(u, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  }
  assertPublicFinalHopUrl(res && res.url);
  if (!res.ok) return { status: res.status, text: '', ct: '' };
  const len = Number(res.headers.get('content-length') || 0);
  if (len > cap) return { status: res.status, text: '', ct: '', tooLarge: true };
  const buf = await res.arrayBuffer();
  if (buf.byteLength > cap) return { status: res.status, text: '', ct: '', tooLarge: true };
  return { status: res.status, text: new TextDecoder('utf-8', { fatal: false }).decode(buf), ct: String(res.headers.get('content-type') || '') };
}

async function guardedJson(url, opts = {}) {
  const r = await guardedText(url, opts);
  if (r.status !== 200 || !r.text) return { status: r.status, json: null };
  try { return { status: r.status, json: JSON.parse(r.text) }; } catch { return { status: r.status, json: null }; }
}

// ── search + conservative matcher ───────────────────────────────────────────
function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function nekowatchSearch(query) {
  const u = `${SITE}/api/anime/search?q=${encodeURIComponent(String(query).slice(0, 120))}`;
  const { status, json } = await guardedJson(u, { headers: BASE_HEADERS, cap: BODY_CAP.search });
  // ok:false = transport/refusal class (429/5xx/timeout/cap-breach). The
  // caller must NEVER cache a no-match from this rung — a transient failure
  // under a saturated fan-out would otherwise poison the catalog mapping for
  // the full 24h TTL (measured live: one contended round → 24h of honest
  // zeros). Genuine-empty (clean 200, zero matching rows) caches as before.
  if (status !== 200 || !json) return { ok: false, items: [] };
  const items = Array.isArray(json.items) ? json.items : [];
  return {
    ok: true,
    items: items.map((it) => ({
      id: Number(it.id),
      title: String(it.title || ''),
      titles: Array.isArray(it.titles) ? it.titles.map(String) : [],
      seasonYear: Number(it.seasonYear) || null,
      format: String(it.format || ''),
      episodes: Number(it.episodes) || null,
      status: String(it.status || ''),
    })).filter((x) => Number.isSafeInteger(x.id) && x.id > 0),
  };
}

// Conservative matcher (Task-447 doctrine — never a wrong title, never a
// wrong season). Returns { id, entry, bare }:
//   bare:false → season-rung match (per-season numbering)
//   bare:true  → bare-title match (long-runner absolute numbering; caller
//                 resolves against the TMDB-offset absolute episode, guarded
//                 by entry.episodes)
async function matchNekowatchId({ title, season, episode }) {
  const key = `${normalizeTitle(title)}|s${season || 1}`;
  const cached = _searchCache.get(key);
  if (cached && (Date.now() - cached.at) < SEARCH_CACHE_TTL_MS) return cached.match;
  if (cached) _searchCache.delete(key);
  const inflight = _searchInflight.get(key);
  if (inflight) return inflight;

  const job = (async () => {
    const want = Number(episode) || 0;
    const rungs = [];
    if (season && season >= 2) rungs.push(`${title} Season ${season}`, `${title} ${season}`);
    rungs.push(title);
    const wantT = normalizeTitle(title);
    let bareFallback = null; // exact-title bare match for the S≥2 absolute path
    let anyOk = false; // ≥1 rung answered a clean 200 (cache-eligibility gate)
    for (let ri = 0; ri < rungs.length; ri++) {
      const { ok: rungOk, items } = await nekowatchSearch(rungs[ri]).catch(() => ({ ok: false, items: [] }));
      if (rungOk) anyOk = true;
      for (const it of items) {
        const pool = [it.title, ...it.titles];
        if (!pool.some((x) => normalizeTitle(x) === wantT)) continue;
        const fmt = it.format.toUpperCase();
        if (fmt && !['TV', 'TV_SHORT', 'ONA', 'OVA', 'MOVIE'].includes(fmt)) continue;
        if (ri === rungs.length - 1) {
          // Bare rung: coverage guard against the ABSOLUTE episode the
          // caller resolves (episode here = the per-season number; the
          // absolute check happens in getStreams against entry.episodes).
          if (it.episodes != null && it.episodes <= 0) continue;
          if (!bareFallback) bareFallback = it;
          continue;
        }
        // Season rung: per-season numbering — coverage guard on the
        // per-season episode number.
        if (it.episodes != null && want > 0 && it.episodes < want) continue;
        const match = { id: it.id, entry: it, bare: false };
        _searchCache.set(key, { at: Date.now(), match });
        return match;
      }
    }
    const match = bareFallback ? { id: bareFallback.id, entry: bareFallback, bare: true } : null;
    // Cache ONLY genuine no-match (≥1 rung answered clean): a transport
    // failure returns null UNCACHED so the next request retries the search.
    if (anyOk) _searchCache.set(key, { at: Date.now(), match });
    return match;
  })();

  _searchInflight.set(key, job);
  try { return await job; } finally { _searchInflight.delete(key); }
}

// ── absolute episode (TMDB season offsets — the Anikoto/AniPm pattern) ──────
async function absoluteEpisode(tmdbShowId, season, episode) {
  const s = Number(season) || 1;
  const e = Number(episode) || 1;
  if (s <= 1) return e;
  const cached = _absCache.get(tmdbShowId);
  if (cached && (Date.now() - cached.at) < ABS_OFFSET_CACHE_TTL_MS) {
    const base = cached.offsets[s] || 0;
    return base > 0 ? base + e : e;
  }
  try {
    const u = `https://api.themoviedb.org/3/tv/${tmdbShowId}?api_key=${TMDB_PRIMARY}`;
    const { status, json } = await guardedJson(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, cap: 1 * 1024 * 1024, timeoutMs: 8000 });
    if (status !== 200 || !json) return e;
    const offsets = {};
    let acc = 0;
    for (const sn of (json.seasons || [])) {
      const n = Number(sn.season_number);
      const cnt = Number(sn.episode_count) || 0;
      if (Number.isFinite(n) && n > 0) { offsets[n] = acc; acc += cnt; }
    }
    _absCache.set(tmdbShowId, { at: Date.now(), offsets });
    const base = offsets[s] || 0;
    return base > 0 ? base + e : e;
  } catch { return e; }
}

// ── fuzzy-provider gate (episodes meta: matchScore + episode presence) ──────
// ONE call for ALL fuzzy slugs, cached 24h, single-flight. Returns:
//   { [slug]: { matchScoreOk: bool, hasSub: Set<number>, hasDub: Set<number> } }
// Providers WITHOUT a usable meta (missing matchScore) stay gated OFF —
// fail-closed: an unknown matcher class never resolves.
async function episodeGate(nekoId, wantedEpisode) {
  const cached = _gateCache.get(nekoId);
  if (cached && (Date.now() - cached.at) < GATE_CACHE_TTL_MS) return cached.gate;
  if (cached) _gateCache.delete(nekoId);
  const inflight = _gateInflight.get(nekoId);
  if (inflight) return inflight;

  const job = (async () => {
    const u = `${SITE}/api/anime/episodes/${GATE_SLUGS}/${nekoId}?map=false`;
    const { status, json } = await guardedJson(u, { headers: BASE_HEADERS, cap: BODY_CAP.gate, timeoutMs: 15000 });
    if (status !== 200 || !json || typeof json !== 'object') return null;
    const gate = {};
    const want = Number(wantedEpisode) || 0;
    for (const p of PROVIDERS) {
      if (p.cls !== 'fuzzy') continue;
      const pv = json[p.prov]; // gate body is keyed by provider NAME (measured)
      if (!pv || typeof pv !== 'object') continue;
      const meta = pv.meta || {};
      const score = Number(meta.matchScore);
      if (!Number.isFinite(score) || score < 0.99) { gate[p.key] = { matchScoreOk: false, hasSub: new Set(), hasDub: new Set() }; continue; }
      const eps = pv.episodes || {};
      const hasSub = new Set((Array.isArray(eps.sub) ? eps.sub : []).map((x) => Number(x && x.number)).filter(Number.isFinite));
      const hasDub = new Set((Array.isArray(eps.dub) ? eps.dub : []).map((x) => Number(x && x.number)).filter(Number.isFinite));
      gate[p.key] = { matchScoreOk: true, hasSub, hasDub };
    }
    _gateCache.set(nekoId, { at: Date.now(), gate });
    return gate;
  })();

  _gateInflight.set(nekoId, job);
  try { return await job; } finally { _gateInflight.delete(nekoId); }
}

// ── resolve one (provider, audio, episode) ──────────────────────────────────
async function resolveProvider(slug, nekoId, audio, n, { fresh = false } = {}) {
  const ck = `${slug}|${nekoId}|${audio}|${n}`;
  // fresh (Task 459 self-heal): skip the cache READ so the re-mint gets a NEW
  // signature minted on the CURRENT pinned connection — the cached row would
  // carry the dead connection's signature (3min TTL, pre-churn). The fresh
  // result is still written back, so the next ordinary resolve reuses it.
  if (!fresh) {
    const cached = _resolveCache.get(ck);
    if (cached && (Date.now() - cached.at) < RESOLVE_CACHE_TTL_MS) return cached.data;
    if (cached) _resolveCache.delete(ck);
  }
  const inflight = _resolveInflight.get(ck);
  if (inflight && !fresh) return inflight;

  const job = (async () => {
    const u = `${SITE}/api/anime/watch/${slug}/${nekoId}/${audio}/${slug}-${n}`;
    const { status, json } = await guardedJson(u, { headers: RESOLVE_HEADERS, cap: BODY_CAP.resolve, timeoutMs: 9000 });
    if (status !== 200 || !json || json.ok !== true) return null;
    const streams = (Array.isArray(json.streams) ? json.streams : [])
      .filter((s) => s && typeof s.url === 'string')
      .map((s) => ({
        url: s.url.startsWith('http') ? s.url : `${SITE}${s.url.startsWith('/') ? '' : '/'}${s.url}`,
        kind: String(s.kind || ''),
        quality: String(s.quality || ''),
        label: String(s.label || slug),
      }));
    const subtitles = (Array.isArray(json.subtitles) ? json.subtitles : [])
      .filter((t) => t && typeof t.url === 'string')
      .map((t) => ({
        url: t.url.startsWith('http') ? t.url : `${SITE}${t.url.startsWith('/') ? '' : '/'}${t.url}`,
        label: String(t.label || 'English'),
        lang: String(t.lang || 'en'),
      }));
    return { slug, audio, streams, subtitles };
  })();

  _resolveInflight.set(ck, job);
  try {
    const data = await job;
    if (data) _resolveCache.set(ck, { at: Date.now(), data });
    return data;
  } finally { _resolveInflight.delete(ck); }
}

// ── master validation + shaping (quality label + multi-audio sniff) ─────────
function qualityLabelFromMaster(masterText) {
  const res = /RESOLUTION=(\d+)x(\d+)/.exec(masterText || '');
  if (!res) return null;
  const h = Number(res[2]);
  if (h >= 2160) return '2160p';
  if (h >= 1440) return '1440p';
  if (h >= 1080) return '1080p';
  if (h >= 720) return '720p';
  if (h >= 480) return '480p';
  if (h >= 360) return '360p';
  return `${h}p`;
}

function audioGroupsFromMaster(masterText) {
  const langs = new Set();
  for (const m of String(masterText || '').matchAll(/#EXT-X-MEDIA:TYPE=AUDIO[^\n]*/gi)) {
    const row = m[0];
    const lang = /LANGUAGE="([^"]*)"/i.exec(row) || /NAME="([^"]*)"/i.exec(row);
    if (lang && lang[1] && !/^unknown$/i.test(lang[1])) langs.add(lang[1].trim());
  }
  return [...langs];
}

// Bounded master fetch + #EXTM3U/variant/segment-shape validation. Returns
// { ok, quality, audioLangs } — a card ships only when ok:true (dead windows
// drop; the addon's refresh re-validates).
async function validateMaster(url) {
  try {
    const r = await guardedText(url, { headers: { 'User-Agent': UA, Accept: 'application/vnd.apple.mpegurl, */*' }, cap: BODY_CAP.master, timeoutMs: 7000 });
    if (r.status !== 200 || !r.text) return { ok: false, reason: `master ${r.status}` };
    if (!r.text.includes('#EXTM3U')) return { ok: false, reason: 'master not-hls' };
    const variantLine = r.text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
    if (!variantLine) return { ok: false, reason: 'master no variants' };
    const vAbs = new URL(variantLine, url).href;
    const v = await guardedText(vAbs, { headers: { 'User-Agent': UA, Accept: 'application/vnd.apple.mpegurl, */*' }, cap: BODY_CAP.master, timeoutMs: 7000 });
    if (v.status !== 200 || !v.text || !v.text.includes('#EXTM3U')) return { ok: false, reason: 'variant not-hls' };
    const segLine = v.text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
    if (!segLine) return { ok: false, reason: 'variant no segments' };
    return {
      ok: true,
      quality: qualityLabelFromMaster(r.text),
      audioLangs: audioGroupsFromMaster(r.text),
      variantUrl: vAbs,
    };
  } catch (e) {
    return { ok: false, reason: e?.message || 'master fetch failed' };
  }
}

// Bounded file-kind probe (animegg mp4s ride their proxy too): confirm the
// bytes answer 200/206 with a media content-type before the card ships.
async function probeFileKind(url) {
  try {
    const u = new URL(url);
    assertPublicProbeEntry(u.href);
    const res = await fetch(u, { headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(7000), redirect: 'follow' });
    assertPublicFinalHopUrl(res && res.url);
    if (res.status !== 200 && res.status !== 206) return { ok: false, reason: `probe ${res.status}` };
    const ct = String(res.headers.get('content-type') || '');
    if (!/video|octet-stream|mpegurl/i.test(ct)) return { ok: false, reason: `ct ${ct}` };
    return { ok: true, quality: null, audioLangs: [] };
  } catch (e) {
    return { ok: false, reason: e?.message || 'probe failed' };
  }
}

// ── subtitle track shaping (pass-through; the source layer /proxy-wraps) ────
// Thumbnail-sprite rows (lang:"subtitle", measured on the megaplay class)
// never pass. Dedupe on (lang,label). The .vtt tracks render everywhere;
// .ass renders in Stremio's libass — a player that can't parse a sidecar
// track skips it (non-fatal by design).
function shapeSubtitles(rawSubs) {
  const out = [];
  const seen = new Set();
  for (const t of (rawSubs || [])) {
    if (out.length >= 20) break;
    if (!t || typeof t.url !== 'string' || !/^https?:\/\//.test(t.url)) continue;
    const lang = String(t.lang || 'en').trim().slice(0, 12) || 'en';
    if (/^subtitle$/i.test(lang)) continue; // thumbnail sprite, not a subtitle
    const label = String(t.label || 'English').trim().slice(0, 40) || 'English';
    const dk = `${lang.toLowerCase()}|${label.toLowerCase()}`;
    if (seen.has(dk)) continue;
    seen.add(dk);
    out.push({ id: lang.slice(0, 8), url: t.url, lang: label });
  }
  return out;
}

// ── public API: getStreams (raw rows for the source layer) ──────────────────
// Returns rows: { url, name, quality, audioLangs, subtitles, audio }
// The SOURCE layer (Nekowatch.js) builds final cards: nuvioForceHls → /proxy
// whole-tree, subtitle /proxy wraps with subsan, per-card labels.
async function getStreams({ mediaType, season, episode, title, year, tmdbId } = {}) {
  const isSeries = mediaType === 'series' || (season !== undefined && season !== null);
  const s = isSeries ? Math.max(1, parseInt(season, 10) || 1) : 0;
  const e = isSeries ? Math.max(1, parseInt(episode, 10) || 1) : 1;
  const query = String(title || '').trim();
  if (!query) return [];

  // 1. Map → nekowatch id (conservative matcher).
  const match = await matchNekowatchId({ title: query, season: s || undefined, episode: e }).catch(() => null);
  if (!match || !match.id) {
    console.log(`[nekowatch] no catalog match for "${query}"${isSeries ? ` S${s}E${e}` : ''} (honest zero)`);
    return [];
  }
  const nekoId = match.id;

  // 2. Episode number: season rung → per-season; bare rung → absolute
  //    (TMDB season offsets, coverage-guarded against entry.episodes).
  let n = e;
  if (isSeries && match.bare && s >= 2) {
    n = tmdbId ? await absoluteEpisode(tmdbId, s, e) : e;
    const total = Number(match.entry && match.entry.episodes) || 0;
    if (total > 0 && n > total) {
      console.log(`[nekowatch] "${query}" S${s}E${e} → abs E${n} > catalog ${total} (honest zero)`);
      return [];
    }
  }

  // 3. Gate the fuzzy class (matchScore ≥ 0.99 + episode presence per audio).
  const gate = await episodeGate(nekoId, n).catch(() => null);

  // 4. Parallel resolve fan-out across the whole measured roster.
  const pairs = [];
  for (const p of PROVIDERS) {
    if (p.cls === 'exact') {
      pairs.push({ slug: p.key, label: p.label, audio: 'sub' });
      pairs.push({ slug: p.key, label: p.label, audio: 'dub' });
    } else if (gate && gate[p.key] && gate[p.key].matchScoreOk) {
      if (gate[p.key].hasSub.has(n)) pairs.push({ slug: p.key, label: p.label, audio: 'sub' });
      if (gate[p.key].hasDub.has(n)) pairs.push({ slug: p.key, label: p.label, audio: 'dub' });
    }
  }
  if (!pairs.length) {
    console.log(`[nekowatch] "${query}" S${s}E${e}: no gated provider offers E${n} (honest zero)`);
    return [];
  }
  const resolved = await Promise.all(pairs.map((pr) =>
    resolveProvider(pr.slug, nekoId, pr.audio, n).then((r) => (r ? { ...pr, ...r } : null)).catch(() => null)
  ));

  // 5. Validate + shape (master gate = quality + multi-audio sniff) —
  //    PARALLEL fan-out: the sequential loop let 10 (master+variant) rungs ×
  //    7s timeouts stack ~140s of wall-clock under a saturated 80-source
  //    fan-out — the cold-request budget killer (measured: hard-ship 29.3s
  //    fired with nekowatch still validating). Each provider+audio keeps the
  //    first VALIDATED stream (dead windows drop; refresh re-validates).
  const validated = await Promise.all(resolved.map(async (r) => {
    if (!r) return null;
    const playable = r.streams.filter((st) => st.kind === 'hls' || st.kind === 'file');
    for (const st of playable) {
      const v = st.kind === 'hls' ? await validateMaster(st.url) : await probeFileKind(st.url);
      if (!v.ok) {
        console.log(`[nekowatch] ${r.label} ${r.audio} dropped: ${v.reason}`);
        continue;
      }
      return { r, st, quality: v.quality || st.quality || (st.kind === 'file' ? '360p' : ''), audioLangs: v.audioLangs || [] };
    }
    return null;
  }));
  const rows = [];
  const seenCards = new Set();
  for (const v of validated) {
    if (!v) continue;
    const rk = `${v.r.slug}|${v.r.audio}|${v.quality}`;
    if (seenCards.has(rk)) continue;
    seenCards.add(rk);
    rows.push({
      url: v.st.url,
      name: v.r.label,
      quality: v.quality,
      audio: v.r.audio,
      audioLangs: v.audioLangs,
      kind: v.st.kind,
      // Task 459: self-heal context — the /proxy replay carries this as its
      // neko= param so a 403 invalid_hls_signature can re-mint THIS episode
      // server-side (slug+id+audio+episode identify the resolve call).
      ref: `${v.r.slug}|${nekoId}|${v.r.audio}|${n}`,
    });
  }

  // 6. Subtitles: take the FIRST resolving track set (sprite rows filtered).
  //    The source layer wraps every url through /proxy+subsan.
  const withSubs = resolved.find((r) => r && r.subtitles && r.subtitles.length);
  const subtitles = withSubs ? shapeSubtitles(withSubs.subtitles) : [];

  console.log(`[nekowatch] ${rows.length} server row(s) for "${query}"${isSeries ? ` S${s}E${e}` : ` (movie)`} → nekoId ${nekoId} E${n}`);
  return { rows, subtitles };
}

// ── Task 459: 403 self-heal — re-mint the relay tree and serve the rung ─────
// Called by the /proxy branch in index.js when a nekowatch relay replay
// answers 403 invalid_hls_signature (the connection the signature was minted
// on is gone — idle eviction, Render's documented periodic egress rotation,
// deploy recycle). The signature cannot be re-derived (HMAC'd upstream), so
// the ONLY heal is a FRESH resolve (new signature minted on the CURRENT
// pinned connection) + structural re-location of the requested rung inside
// the fresh tree. Every fetch below rides the pinned dispatcher — the same
// connection the fresh signature was minted on — so the fresh rung validates.
//
//   ref        — "slug|nekoId|audio|n" from the card's neko= param (validated
//                fail-closed: known slug, sub|dub, safe integers)
//   wantedUrl  — the full signed relay url the /proxy request carried (its
//                INNER ?url= param identifies the rung: master / variant /
//                segment / subtitle sidecar)
//   isSubtitle — true when the /proxy request carried subsan=1 (sidecar)
//
// Returns { ok, status, ct, text?, buf?, headers? } — text for m3u8/vtt rungs
// (caller rewrites/serves), buf for byte rungs (caller streams). Honest
// { ok:false } on any gate/refusal — the caller then serves the original 403.
const _remintInflight = new Map();
async function remintNekoRung({ ref, wantedUrl, isSubtitle = false, rangeHeader = '' } = {}) {
  try {
    const parts = String(ref || '').split('|').map((x) => String(x || '').trim());
    if (parts.length !== 4) return { ok: false, reason: 'ref shape' };
    const [slug, idRaw, audio, nRaw] = parts;
    if (!PROVIDERS.some((p) => p.key === slug)) return { ok: false, reason: 'ref slug' };
    if (audio !== 'sub' && audio !== 'dub') return { ok: false, reason: 'ref audio' };
    const nekoId = Number(idRaw);
    const n = Number(nRaw);
    if (!Number.isSafeInteger(nekoId) || nekoId <= 0 || !Number.isSafeInteger(n) || n <= 0) {
      return { ok: false, reason: 'ref ints' };
    }
    const wanted = new URL(String(wantedUrl || ''));
    assertPublicProbeEntry(wanted.href);
    const wantedInner = wanted.searchParams.get('url') || '';
    if (!/^https?:\/\//i.test(wantedInner)) return { ok: false, reason: 'inner url' };
    const innerU = new URL(wantedInner);
    assertPublicProbeEntry(innerU.href);
    const wantedPath = innerU.pathname;
    const wantedIsM3u8 = /\.m3u8($|\?)/i.test(wantedInner) || wantedPath.includes('/m3u8');

    // Stampede guard: one re-mint per (ref, wanted rung) at a time; concurrent
    // players on the same episode await the same job.
    const mk = `${ref}|${isSubtitle ? 's' : 'v'}|${wantedPath}`;
    if (_remintInflight.has(mk)) return _remintInflight.get(mk);
    const job = (async () => {
      // 1. FRESH resolve — new signature, minted on the CURRENT connection
      //    (cache read bypassed; result written back for the hot path).
      const fresh = await resolveProvider(slug, nekoId, audio, n, { fresh: true });
      if (!fresh) return { ok: false, reason: 'fresh resolve empty' };

      // 2. Subtitle sidecars: the fresh resolve carries them directly.
      if (isSubtitle) {
        for (const t of fresh.subtitles || []) {
          if (sameRelayPath(t.url, wantedPath)) return await fetchRungText(t.url);
        }
        return { ok: false, reason: 'sidecar not in fresh resolve' };
      }

      // 3. Video rungs: locate the wanted rung inside the fresh tree.
      const streams = (fresh.streams || []).filter((st) => st.kind === 'hls' || st.kind === 'file');
      // 3a. master or file row — direct inner-path match against the rows.
      for (const st of streams) {
        if (sameRelayPath(st.url, wantedPath)) {
          return wantedIsM3u8 ? await fetchRungText(st.url) : await fetchRungBytes(st.url, rangeHeader);
        }
      }
      // 3b. variant/segment: walk the fresh master(s), match children by
      //     inner path (paths are stable per episode; only token/sig/exp
      //     query params rotate). Bounded: ≤4 variants × ≤1 fetch each.
      for (const st of streams.filter((x) => x.kind === 'hls')) {
        const masterText = await fetchRungText(st.url);
        if (!masterText.ok || !masterText.text || !masterText.text.includes('#EXTM3U')) continue;
        if (wantedIsM3u8) {
          for (const child of hlsChildren(masterText.text, st.url)) {
            if (sameRelayPath(child, wantedPath)) return await fetchRungText(child);
          }
          continue;
        }
        for (const child of hlsChildren(masterText.text, st.url)) {
          const v = await fetchRungText(child);
          if (!v.ok || !v.text || !v.text.includes('#EXTM3U')) continue;
          for (const seg of hlsChildren(v.text, child)) {
            if (sameRelayPath(seg, wantedPath)) return await fetchRungBytes(seg, rangeHeader);
          }
        }
      }
      return { ok: false, reason: 'rung not found in fresh tree' };
    })();
    _remintInflight.set(mk, job);
    try { return await job; } finally { _remintInflight.delete(mk); }
  } catch (e) {
    return { ok: false, reason: e?.message || 'remint failed' };
  }
}

// True when a candidate relay url's INNER path matches the wanted inner path
// (query params rotate per mint — path is the stable identity).
function sameRelayPath(candidateRelayUrl, wantedInnerPath) {
  try {
    const cu = new URL(String(candidateRelayUrl || ''), SITE);
    const inner = cu.searchParams.get('url') || '';
    if (!inner) return false;
    return new URL(inner).pathname === wantedInnerPath;
  } catch { return false; }
}

// Children of an m3u8 body: non-comment lines + URI="…" attributes, resolved
// against the playlist's own relay url (children are root-relative ON the
// site's relay and inherit its query — the measured Task-455 shape).
function hlsChildren(m3u8Text, baseUrl) {
  const out = [];
  const base = new URL(String(baseUrl || ''), SITE);
  for (const line of String(m3u8Text || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    if (t.startsWith('#')) {
      for (const m of t.matchAll(/URI="([^"]+)"/g)) out.push(new URL(m[1], base).href);
    } else {
      out.push(new URL(t, base).href);
    }
  }
  return out;
}

// Fetch one relay rung as text (m3u8/vtt classes) via the pinned dispatcher.
async function fetchRungText(url) {
  const r = await guardedText(url, { headers: { 'User-Agent': UA }, cap: BODY_CAP.master, timeoutMs: 15000 });
  return { ok: r.status === 200 && !!r.text, status: r.status, ct: r.ct, text: r.text };
}

// Fetch one relay rung as bytes (segment/file class) via the pinned
// dispatcher, Range preserved, bounded read (2MB window — a segment).
async function fetchRungBytes(url, rangeHeader = '') {
  const u = new URL(url);
  assertPublicProbeEntry(u.href);
  const dispatcher = await getRelayDispatcher();
  const { fetch: undiciFetch } = await import('undici');
  const headers = { 'User-Agent': UA, Accept: '*/*' };
  if (rangeHeader) headers.Range = rangeHeader;
  const res = dispatcher
    ? await undiciFetch(u, { headers, signal: AbortSignal.timeout(20000), redirect: 'follow', dispatcher })
    : await fetch(u, { headers, signal: AbortSignal.timeout(20000), redirect: 'follow' });
  assertPublicFinalHopUrl(res && res.url);
  if (res.status !== 200 && res.status !== 206) return { ok: false, status: res.status };
  const cap = 8 * 1024 * 1024;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (got > cap) { try { await reader.cancel(); } catch { } return { ok: false, status: res.status, tooLarge: true }; }
  }
  return {
    ok: true,
    status: res.status,
    ct: String(res.headers.get('content-type') || 'application/octet-stream'),
    buf: Buffer.concat(chunks),
    contentRange: res.headers.get('content-range') || '',
    acceptRanges: res.headers.get('accept-ranges') || '',
  };
}

module.exports = {
  getStreams,
  matchNekowatchId,
  episodeGate,
  resolveProvider,
  validateMaster,
  probeFileKind,
  qualityLabelFromMaster,
  audioGroupsFromMaster,
  absoluteEpisode,
  normalizeTitle,
  shapeSubtitles,
  getRelayDispatcher,
  remintNekoRung,
  PROVIDERS,
  SITE,
  BASE_HEADERS,
  RESOLVE_HEADERS,
};
