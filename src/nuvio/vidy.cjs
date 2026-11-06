const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 390 (audit-cf-run1: nuvio-bare-fetch-tier vidy.cjs): entry+final-hop egress policy on scraper rungs
const { guardedProbeFetch, assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs'); // Task 390: got-tier parity on the primary rungs
// src/nuvio/vidy.cjs
// vidy.st — Multi-Server Stream Extractor (direct playable HLS up to 4K)
//
// Reverse-engineered from the vidy.st embed player (Task 248, byte-verified):
//
// CHAIN (movie/TV — the "city servers"):
//   1. GET https://api.wecollege.net/seed?mediaId=<tmdbId>
//        → { seed, ttlMs }  (seed rotates per request; cacheable ~30s)
//   2. GET https://api.wecollege.net/<city>/sources
//        ?title=<title>&mediaType=movie|tv&year=<y>&episodeId=<e>&seasonId=<s>
//        &tmdbId=<tmdb>&imdbId=<tt...>&enc=2&seed=<seed>
//        → base64url ciphertext
//   3. Decrypt: base64url → bytes; XOR with a keystream derived from
//      (seed, tmdbId); first 4 plaintext bytes MUST be the magic "mvm1";
//      the rest is UTF-8 JSON: { sources:[{quality,url}], subtitles:[{lang,url}], thumbnail? }
//
//   The keystream cipher was ported 1:1 from the site bundle (webpack chunk
//   6476/122 module 1229) and verified live: Inception miami/boise decrypt to
//   2160p/1080p/720p/480p masters; ffprobe of the 2160p master = 3840x2160
//   H.264 + AAC; 5s ffmpeg extract OK (scripts/task248c/d + task248f).
//
//   Playback contract (measured):
//     - Playlist hosts (moon.zenoak.top /vd/ + /vdb/, sun.paleoak.top /r6/,
//       *.workers.dev/video.m3u8) are REFERER-GATED: 403/404 without
//       `Referer: https://vidy.st/`, 200 with it. Cards ship that Referer via
//       buildStreamResults → meta.nuvioReferer → /proxy (which also injects it
//       on every rewritten segment URL).
//     - Segment host (stormhive.top) is OPEN (200 with any headers).
//     - austin (qixno442run.com) returns 302 + URL embeds the requester IP —
//       playable because /proxy fetches from the SAME egress that signed.
//
// ANIME (doc-accurate — vidy.st routes doc, Task 249 rework):
//   The site's routes are /movie/{tmdbId}, /tv/{tmdbId}/{s}/{e} and
//   /anime/{anilistId}/{episode} — "Movies use a TMDB id. Series add season
//   and episode. Anime uses an AniList id plus episode. Missing season or
//   episode values default to 1." The anime player (bundle page chunk
//   8760) then resolves the chain INTERNALLY:
//     1. AniList GraphQL (graphql.anilist.co) → English title + episodes
//     2. GET https://anime.vidy.st/api/search?keyword=<AniList title>&page=1
//        → { results: { data: [{ slug: "<id>/ep-1", title, sub, dub, type }] } }
//        (exact title match preferred, else first row — site's own logic)
//     3. GET https://api.wecollege.net/anikoto/sources-id
//        ?providerId=<slug-id>&episodeId=<n>&dub=<bool>
//        → PLAIN JSON { mediaSources: { sources, subtitles }, details: { episodes } }
//        dub comes from the page's ?dub= flag → SUB and DUB are separate calls.
//   The addon mirrors that chain: the Stremio IMDb id is resolved to the
//   AniList entry (GraphQL search, AniDoor's format-filtered title scoring;
//   season-aware for TMDB S≥2), and the SEARCH uses the AniList English
//   title — the TMDB name alone can mismatch anikoto's catalog.
//   Measured 2026-10-11: anikoto/sources-id returns 200 with EMPTY sources
//   for every title (real browser capture agrees — scripts/task248e,
//   re-measured Task 249 scripts/task249_doc_chain_probe.mjs) while the
//   search endpoint is healthy and reports sub/dub episode counts. The leg
//   is doc-accurate and self-heals; while it answers empty, anime falls
//   back to the city servers via TMDB-TV ids (Jujutsu Kaisen S1E1 2160p
//   verified live) so anime cards keep flowing.
//
// Rate limiting (RE-measured Task 263): api.wecollege.net 429s under BURSTS
// (~10 rapid calls; refill ≈ 11s — it is a short burst window, not a long
// budget). Cities are queried in batches of 4 with 600ms gaps on ONE sweep
// seed, one retry per city on 401/429/5xx/timeout, a 24s internal deadline
// (partial results returned — mirrors streamxtv.cjs), a 15s→60s cooldown
// ladder, and a stale-serve cache so a hot window costs the user nothing.
//
// CITIES (19 in the site bundle; 12 wired here):
//   miami/boise   — "Original audio. May have 4K" (measured: 2160p+1080p+720p+480p)
//   vegas/reno/oakland/seattle/phoenix/atlanta/portland — "Original audio"
//   austin        — Indian multi-audio (quality field = Hindi/English/Tamil/Telugu)
//   munich/berlin — German audio (language=german / altTitle params)
//   paris         — French audio; delhi — Hindi audio; cancun — Spanish
//   madrid — DROPPED (Task 263: /madrid/sources answers 404 Route Not Found)
//   dallas/tampa/orlando — same "original audio" class as vegas, SKIPPED to
//   halve the 429 surface (their payload duplicates vegas-class results).

'use strict';

const API_BASE = 'https://api.wecollege.net';
const ANIME_SEARCH_BASE = 'https://anime.vidy.st/api';
const ANILIST_GQL = 'https://graphql.anilist.co';
// AniList formats that count as real anime — NOT music videos (AniDoor's
// measured filter; MUSIC entries are 3-min promo clips that would ghost).
const ANIME_SERIES_FORMATS = new Set(['TV', 'TV_SHORT', 'OVA', 'ONA', 'SPECIAL']);
const ANIME_MOVIE_FORMATS = new Set(['MOVIE']);
const REFERER = 'https://vidy.st/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── Sweep tuning (measured 429 surface, see header) ─────────────────────────
const SWEEP_DEADLINE_MS = 24000;   // internal deadline — partial results returned
const BATCH_SIZE = 4;              // cities per batch
const BATCH_DELAY_MS = 600;        // gap between batches
const REQUEST_TIMEOUT_MS = 7000;   // per city attempt (healthy answers land in 1-3s)
const CITY_RETRIES = 1;            // one retry per city (2 attempts total)
const RETRY_BACKOFF_MS = 1600;     // 429/5xx backoff
// Cooldown ladder (Task 263 measured: window refills in ~11s; prod showed
// 300s lockouts while the upstream was healthy again seconds later).
const COOLDOWN_BASE_MS = 15000;
const COOLDOWN_MAX_MS = 60000;
// anikoto empty-marker: the /anikoto/sources-id leg has answered 200-with-EMPTY
// for every title since Task 249 (platform player-IP gate) while burning 2
// wecollege window calls per anime request. When a probe parses to zero rows,
// stop probing for 30min (city fallback keeps delivering); any non-empty
// answer clears the marker immediately (self-heal stays fast).
const EXTENDED_ENTRY_MS = 12000;   // extended wave starts only before this mark
const MAX_SUBTITLES = 20;          // deduped by language (repo convention)

// Wave 1 — primary English-audio cities (4K-capable first). Trimmed to 6:
// the API's per-IP window is ~20 calls (measured 429s), seed+sources = 2
// calls per city, so 6 cities = 12 calls keeps a sweep inside the window.
// vegas (timeout-prone, 9s+) and portland (paleoak duplicate class) moved to
// the extended wave.
const PRIMARY_CITIES = ['miami', 'boise', 'seattle', 'phoenix', 'atlanta', 'reno'];
// Wave 2 — bonus audio servers; only swept while a primary city already
// delivered (protects the 429 budget when the upstream is throttling us).
// Task 476 adds dallas + nashville from the CURRENT movy.sx bundle (the same
// api.wecollege.net backend — dallas measured live this session: majorplay
// source + a real subtitle track; nashville: finalsignal fine/ Auto; BOTH
// answered through the builtin relay). chicago (401) and oakland (500) were
// measured failing this session — NOT added (only-add-if-it-works law).
const EXTENDED_CITIES = ['dallas', 'nashville', 'austin', 'munich', 'berlin', 'paris', 'delhi', 'cancun', 'portland', 'vegas'];
// (madrid dropped — Task 263 measured Route GET:/madrid/sources 404, the
// endpoint no longer exists upstream)

// City → audioTracks stamping (rule 35: per-source names from parsed data)
const CITY_AUDIO = {
  austin: null,      // per-card language from the quality field
  munich: ['German'],
  berlin: ['German'],
  paris: ['French'],
  delhi: ['Hindi'],
  cancun: ['Spanish'],
  madrid: ['Spanish'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Shared normalizer for title matching (search pick + AniList scoring).
function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Season markers inside titles — anikoto splits seasons into SEPARATE rows
// ("Frieren: Beyond Journey's End Season 2" is its own row), and AniList
// names sequels "... 2nd Season" / "... II" / "... Part 2".
function seasonMarkRe(n) {
  const num = Number(n);
  if (!num || num < 1) return null;
  return new RegExp(
    `(?:season|part)\\s*0*${num}(?:\\D|$)|(?:\\b0*${num}(?:st|nd|rd|th)\\b)|(?:\\b${'i'.repeat(num)}\\b)`
  );
}

// got-scraping loader (Chrome TLS fingerprint — repo convention)
let _gs = null;
async function getGs() {
  if (_gs !== null) return _gs;
  try { _gs = (await import('got-scraping')).gotScraping; }
  catch { _gs = false; }
  return _gs;
}

// ── Task 416c — ALTERNATE EGRESS (user-approved wire) ────────────────────────
// Production-measured (Task 416b): api.wecollege.net IP-gates the Render
// egress — Cloudflare 403 block pages on EVERY seed attempt while the SAME
// request shape returns a valid seed from other networks. Task 417 measured
// the full egress matrix on live prod: direct (403, current), allorigins /
// corsproxy.io / cors.lol relayed AND target-blocked (the gate eats datacenter
// relay egress too), codetabs/thingproxy/whateverorigin own-origin dead,
// r.jina.ai auth-walled, no alternate API host exists (DNS sweep), and the
// product ships no keyed API (it is an iframe embed whose player resolves
// client-side — that is why the website "works" while the server cannot).
// The two honest ways back: (a) route vidy's API calls through an egress the
// operator provides — either a real proxy (residential/ISP; set
// VIDY_PROXY_URL / EGRESS_PROXY_URL, rides got-scraping proxyUrl) OR a tiny
// URL-relay like a free Cloudflare Worker (set VIDY_RELAY_URL / 
// EGRESS_RELAY_URL; requests go to <relay><encodeURIComponent(target)>), or
// (b) vidy's operators whitelist the datacenter ranges (operator-side, no
// code). This wires (a) in BOTH shapes. Fail-open: unset or malformed →
// direct egress, exactly today's behavior. Relay/proxy URLs may carry
// credentials — NEVER logged raw (host-only tag below). Precedence:
// VIDY_RELAY_URL > VIDY_PROXY_URL/EGRESS_PROXY_URL > direct.
function vidyRelayPrefix() {
  const raw = String(process.env.VIDY_RELAY_URL || process.env.EGRESS_RELAY_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // A relay is a PREFIX: it must not already carry a query payload that
    // would collide with the appended encoded target (a bare ?url= is fine).
    return u.href;
  } catch { return null; }
}

// ── Task 476 — BUILT-IN RELAY (measured end to end, prod + sandbox) ──────────
// Task 417 concluded "the free public relays are blocked too" — this session
// MEASURED one that is NOT: cors.eu.org (a public cors-anywhere worker)
// forwards the CALLER'S Referer downstream, and CF admits the call:
//   • prod rawfetch proof: api.wecollege.net/seed via cors.eu.org + Referer
//     https://vidy.st/ → 200 {seed,…} (direct stays 403 from this egress);
//   • sandbox got-scraping proof: seed→miami/sources→decrypt → 4 qualities
//     incl 2160p, no cookie jar needed (keep-alive carries the session).
// The fallback is a bounded PER-CALL chain with self-heal:
//   direct first (a CF-edge 403 costs ~75-300ms) → on a CF BLOCK PAGE ONLY
//   (403 + <!DOCTYPE html>; the API's own errors are JSON) → remember for
//   RELAY_RECHECK_MS and retry via the relay; while fresh, the relay goes
//   FIRST (no doomed direct hop). Direct re-probes every 10 min so an
//   upstream unblock self-heals without a redeploy. Operator env (above)
//   keeps ABSOLUTE precedence — an armed VIDY_RELAY_URL/VIDY_PROXY_URL
//   disables the builtin chain entirely (operator law from 416c).
const BUILTIN_RELAY_PREFIX = 'https://cors.eu.org/';
const RELAY_RECHECK_MS = 10 * 60 * 1000;
// Task 476 relay budget: sweep starts under the builtin relay are spaced at
// least this far apart (the free worker rate-limits per client IP; measured
// window > 90s). Stale-serve covers users in between.
const RELAY_SWEEP_GAP_MS = 90 * 1000;
const SWEEP_FRESH_MS = 10 * 60 * 1000; // happy-path freshness window (matches the wrapper's playlist lifetime)
const BOOT_GRACE_MS = 15 * 60 * 1000; // post-restart cold-cache window — the only span the gap guards
const MODULE_LOAD_AT = Date.now();
let relayPreferredUntil = 0;
let lastRelaySweepStartAt = 0;
function isCfBlockResponse(status, body) {
  // The gate answers 403 with a ~4.5-5KB Cloudflare HTML page; every real API
  // verdict (seed JSON, enc payload, 401 seed-consumed) is JSON/binary text.
  if (status !== 403) return false;
  const s = String(body || '');
  return /<!doctype html/i.test(s.slice(0, 400)) && /cloudflare|cf-ray|attention required/i.test(s);
}
function vidyRelayState() {
  return { builtinPrefix: BUILTIN_RELAY_PREFIX, preferredForMs: Math.max(0, relayPreferredUntil - Date.now()) };
}
function vidyProxyUrl() {
  const raw = String(process.env.VIDY_PROXY_URL || process.env.EGRESS_PROXY_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch { return null; }
}
function vidyEgressMode() {
  if (vidyRelayPrefix()) return 'relay';
  if (vidyProxyUrl()) return 'proxy';
  if (Date.now() < relayPreferredUntil) return 'relay (builtin)';
  return 'direct';
}
function vidyProxyLogTag() {
  const mode = vidyEgressMode();
  if (mode === 'direct') return null;
  if (mode === 'relay (builtin)') return `${BUILTIN_RELAY_PREFIX.replace(/^https?:\/\//, '')} (builtin)`;
  const raw = mode === 'relay'
    ? String(process.env.VIDY_RELAY_URL || process.env.EGRESS_RELAY_URL || '').trim()
    : vidyProxyUrl();
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}${u.username ? ' (auth)' : ''}`;
  } catch { return '(egress)'; }
}

// ─────────────────────────────────────────────────────────────────────────────
// Cipher — ported byte-for-byte from the vidy.st bundle (module 1229) and
// verified against live payloads (magic "mvm1"). Do not "simplify": the
// schedule's sparse 61-slot table and the group counter semantics are part of
// the wire format.
// ─────────────────────────────────────────────────────────────────────────────
const SHA256_K16 = [1116352408, 1899447441, 3049323471, 3921009573, 961987163, 1508970993, 2453635748, 2870763221, 3624381080, 310598401, 607225278, 1426881987, 1925078388, 2162078206, 2614888103, 3248222580];
const MAGIC = [109, 118, 109, 49]; // "mvm1"

function murmur(e) {
  e >>>= 0; e ^= e >>> 16; e = Math.imul(e, 2246822507) >>> 0;
  e ^= e >>> 13; e = Math.imul(e, 3266489909) >>> 0;
  return (e ^= e >>> 16) >>> 0;
}
function rotl(e, t) {
  e >>>= 0; if ((t &= 31) === 0) return e >>> 0;
  return (e << t | e >>> (32 - t)) >>> 0;
}
function keySchedule(seed, mediaId) {
  // NOTE (verified): (e*(e+1)&1) is 0 for EVERY integer, so the site's
  // odd-length RC4 branch is dead code and the 61-slot schedule always runs.
  const S = Array(61);
  const fnv = (s) => {
    let t = 2166136261;
    for (let i = 0; i < s.length; i++) t = Math.imul(t ^ s.charCodeAt(i), 16777619) >>> 0;
    return murmur(t);
  };
  let s = murmur(fnv(seed) ^ murmur(mediaId >>> 0 ^ 2654435769)) >>> 0;
  for (let e = 0; e < 8; e++) {
    const slot = s % 61;
    s = rotl(s + 2654435769 >>> 0, 7 + (7 & e));
    S[slot] = (s ^ murmur(s)) >>> 0;
    s = murmur(s + slot >>> 0);
  }
  return { S, acc: murmur(2779096485 ^ s) >>> 0 };
}
function keystream(sched, len) {
  // Output byte index counts bytes; the step counter counts 4-byte GROUPS
  // (n++ once per step, feeds imul(2654435769, t+1)). Sparse-table semantics
  // (`d in S`) are load-bearing: holes yield r=0 and S[d]=0.
  const out = new Uint8Array(len);
  let e = 0, grp = 0;
  const { S } = sched;
  while (e < len) {
    const d = sched.acc % 61;
    const r = 0 - Number(d in S);
    const i = S[d] >>> 0;
    const s2 = (i ^ Math.imul(2654435769, grp + 1)) >>> 0;
    const a = sched.acc;
    let lv = ((a ^ s2) >>> 0 | (a & s2 & r) >>> 0) >>> 0;
    lv = (rotl(lv + a >>> 0, 31 & d) ^ rotl(a, 31 & Math.imul(d, 7))) >>> 0;
    const t = murmur(lv + 2654435769 >>> 0);
    S[d] = t >>> 0; sched.acc = t;
    const v = t >>> 0;
    out[e++] = 255 & v;
    if (e < len) out[e++] = v >>> 8 & 255;
    if (e < len) out[e++] = v >>> 16 & 255;
    if (e < len) out[e++] = v >>> 24 & 255;
    grp++;
  }
  return out;
}
function vidyDecrypt(payload, seed, mediaId) {
  const ct = new Uint8Array(Buffer.from(
    payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(4 * Math.ceil(payload.length / 4), '='),
    'base64'
  ));
  const ks = keystream(keySchedule(seed, mediaId), ct.length);
  for (let i = 0; i < ct.length; i++) ct[i] ^= ks[i];
  for (let i = 0; i < MAGIC.length; i++) {
    if (ct[i] !== MAGIC[i]) throw new Error('vidy decrypt failed: bad seed or tampered payload');
  }
  return JSON.parse(Buffer.from(ct.subarray(MAGIC.length)).toString('utf8'));
}

// ── Seed handling ──
// RE-MEASURED (Task 263, scripts/task263_vidy_window2 + _seedstress): the
// Task-248 one-seed-per-city doctrine is OBSOLETE — a single seed now serves
// a whole sweep (9/15 cities on one seed in the endurance run; failures were
// per-city upstream 500/404s, not seed rejections). Seeds still race under
// PARALLEL first use (one 401 STREAMCRYPTO_SEED_INVALID mid-batch-of-4), so
// the sweep mints ONE seed up front and probeCity's 401-retry path (fresh
// per-city seed) absorbs the races. Minting 6-7 seeds per sweep was the main
// 429 trigger on prod (burst of seed calls inside ~2s).
//   Burst window measured: ~10 rapid calls → 429, refill ≈ 11s — the old
// 45s→300s cooldown ladder overshot the refill by up to 27× and starved the
// source (prod logs: cooldown armed 300s mid-sweep, then every round
// fast-zeroed for minutes). Ladder is now 15s → 60s cap.

async function fetchText(path, { query, timeout = REQUEST_TIMEOUT_MS } = {}) {
  const gs = await getGs();
  const url = new URL(path, API_BASE);
  if (query) for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const headers = { 'User-Agent': UA, 'Referer': REFERER, 'Accept': '*/*' };
  const proxyUrl = vidyProxyUrl(); // Task 416c: alternate egress when armed
  const envRelay = vidyRelayPrefix(); // Task 417: operator URL-relay — absolute precedence
  // One got-scraping (or guarded rung) hop. `relayed` hops connect to the
  // relay host and must not carry the proxy option (Task 417 law preserved).
  const runGs = async (requestUrl, relayed) => {
    if (gs) {
      assertPublicProbeEntry(requestUrl); // Task 390: assert the host we CONNECT to
      const res = await gs.get(requestUrl, {
        headers, timeout: { request: timeout }, throwHttpErrors: false, http2: false,
        ...(relayed || !proxyUrl ? {} : { proxyUrl }),
      });
      assertPublicFinalHopUrl(res && res.url);
      return { status: res.statusCode, body: res.body };
    }
    // Task 416c: the guarded-probe fallback rung cannot carry a proxy — direct
    // egress there (unchanged behavior); the got rung is the primary path.
    const r = await guardedProbeFetch(requestUrl, { headers, signal: AbortSignal.timeout(timeout) });
    return { status: r.status, body: await boundedFetchText(r) };
  };
  const viaRelay = (prefix) => runGs(prefix + encodeURIComponent(url.href), true);

  if (envRelay) return viaRelay(envRelay);
  // Task 476: no operator egress armed → the measured builtin chain.
  // Relay-first while the gate is freshly seen; otherwise probe direct (a
  // block page costs ~100-300ms at CF's edge) and flip only on a REAL CF
  // block page — never on an API verdict.
  if (Date.now() >= relayPreferredUntil) {
    const direct = await runGs(url.href, false);
    if (!isCfBlockResponse(direct.status, direct.body)) return direct;
    relayPreferredUntil = Date.now() + RELAY_RECHECK_MS;
    console.log('[vidy] direct egress CF-blocked — builtin relay (cors.eu.org) takes over for 10min');
  }
  return viaRelay(BUILTIN_RELAY_PREFIX);
}

const seedInflight = new Map();
// A 429 from the seed endpoint means the burst window is hot — Task 263
// measured the refill at ~11s, so the ladder backs off just past it (15s
// doubling to a 60s cap) and resets after a clean sweep. Overlapping
// requests during a cooldown are served from the stale-serve cache when
// possible (honest fast-zero only when nothing was ever fetched).
let sweepCooldownUntil = 0;
let sweepCooldownMs = COOLDOWN_BASE_MS;

function noteSeed429() {
  sweepCooldownMs = Math.min(sweepCooldownMs * 2, COOLDOWN_MAX_MS);
  sweepCooldownUntil = Date.now() + sweepCooldownMs;
  console.log(`[vidy] seed 429 — cooldown ${Math.round(sweepCooldownMs / 1000)}s`);
}
function noteSweepSuccess() {
  sweepCooldownMs = COOLDOWN_BASE_MS;
}

// anikoto empty-marker (see constant note above)
const ANIKOTO_EMPTY_TTL_MS = 30 * 60 * 1000;
let anikotoEmptyUntil = 0;

// Stale-serve cache: last successful sweep per media key. When the cooldown
// is armed, a matching entry is served instead of a fast-zero — the user sees
// the source working (the "other addons" behavior) instead of silent zeros,
// and staleness is bounded by the 60s cooldown cap (playlists live ≥10min —
// the wrapper's own this.ttl convention).
// Task 416 continuation — sweep-failure note (status-page honesty; NO
// behavior change): when a sweep produces ZERO rows, remember WHY (the
// per-city failure signatures) so the status layer can explain an honest
// "down" instead of leaving a bare "Probe timed out (8 titles)" as the whole
// story. Production-measured 2026-10-31: api.wecollege.net answers 200 with a
// valid seed to the SAME request shape from a non-blocked network while the
// Render egress gets Cloudflare 403 block pages (and 7s tarpits) on every
// attempt — the site plays in a browser while the server is refused. Cleared
// on any successful sweep; expires after 30 minutes — long enough to survive
// the ~28min background sweep cadence (a 10-min TTL expired before the next
// basket could read it, production-measured on the 1.9.206 deploy) while a
// healed upstream still clears it instantly (any successful getStreams —
// including real user traffic — wipes the note, so staleness is bounded by
// the note TTL only on a totally idle instance, where the row is stale
// anyway).
const SWEEP_NOTE_TTL_MS = 30 * 60 * 1000;
let lastSweepNote = null;
let lastSweepNoteAt = 0;
function noteSweepFailure(text) {
  // Task 417: 260 → 300 — the monitor's restore cap is 300; the honest-zero
  // template with the accepted-egress fix needs the room (measured ≤284).
  lastSweepNote = String(text).slice(0, 300);
  lastSweepNoteAt = Date.now();
}
function getLastSweepNote() {
  if (!lastSweepNote || Date.now() - lastSweepNoteAt > SWEEP_NOTE_TTL_MS) return null;
  return lastSweepNote;
}

// Per-sweep failure tally (diagnostic only — reset at each getStreams entry;
// concurrent sweeps may interleave writes, which is benign for a note).
const sweepDiag = { seedErrs: [], cityErrs: [] };

const SWEEP_CACHE_MAX = 64;
const sweepCache = new Map(); // key → { rows, ts }
function sweepCacheKey(opts) {
  return `${opts.tmdbId}|${opts.mediaType === 'movie' ? 'm' : 's'}|${Number(opts.season) || 1}|${Number(opts.episode) || 1}`;
}
function sweepCachePut(key, rows) {
  sweepCache.delete(key); // refresh LRU recency
  sweepCache.set(key, { rows, ts: Date.now() });
  if (sweepCache.size > SWEEP_CACHE_MAX) sweepCache.delete(sweepCache.keys().next().value);
}

async function fetchSeedOnce(mediaId) {
  const { status, body } = await fetchText('/seed', { query: { mediaId } });
  if (status === 429) {
    noteSeed429();
    throw new Error('seed HTTP 429');
  }
  if (status !== 200) throw new Error(`seed HTTP ${status}`);
  return JSON.parse(body).seed;
}

// Serialized per mediaId so concurrent 401 force-refreshes cannot issue
// racing seeds (a parallel seed burst churns 401s across the whole batch).
async function fetchSeedFresh(mediaId) {
  const key = String(mediaId);
  const running = seedInflight.get(key);
  if (running) return running;
  const p = fetchSeedOnce(mediaId).finally(() => seedInflight.delete(key));
  seedInflight.set(key, p);
  return p;
}

// Normalize the API's quality labels (repo convention: 2160p → '4K').
function normalizeQuality(raw) {
  if (!raw) return 'Auto';
  const q = String(raw).trim();
  const ql = q.toLowerCase();
  if (ql.includes('2160') || /(^|[^a-z])4k([^a-z]|$)/.test(ql)) return '4K';
  if (ql === '1440p') return '1440p';
  if (ql === '1080p') return '1080p';
  if (ql === '720p') return '720p';
  if (ql === '480p' || ql === '480') return '480p';
  if (ql === '360p' || ql === '360') return '360p';
  const m = q.match(/(\d{3,4})p/i);
  if (m) {
    const h = parseInt(m[1]);
    if (h >= 2160) return '4K';
    if (h >= 1080) return '1080p';
    if (h >= 720) return '720p';
    if (h >= 480) return '480p';
    if (h >= 360) return '360p';
  }
  // 'Auto', 'Auto HLS' — and austin's language-labels (Hindi/English/…) are
  // handled by the caller (quality field is a LANGUAGE there, not a
  // resolution) — the wrapper stamps audioTracks and maps to 'Auto'.
  return 'Auto';
}

// One city probe: seed → sources → decrypt → normalized stream objects.
// Returns [] on any failure (honest zero per city).
async function probeCity(city, p, mediaId, deadline, seedOverride, retries = CITY_RETRIES) {
  const extra = {};
  if (city === 'munich') extra.language = 'german';
  if (city === 'berlin' && p.altTitle) extra.altTitle = p.altTitle;
  if (city === 'madrid' && p.altTitle) extra.altTitle = p.altTitle;

  let lastStatus = 0; // 401 → seed-refresh retry skips the backoff
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      if (Date.now() > deadline) break;
      // 401 = consumed seed → the forced refresh below already ran; retry
      // immediately. Everything else (429/5xx/timeout) backs off first.
      if (lastStatus !== 401) await sleep(RETRY_BACKOFF_MS);
    }
    try {
      // Attempt 0 uses the batch-prefetched seed (use-limited server-side —
      // see the seed-handling note); retries always force a fresh one.
      const seed = (attempt === 0 && seedOverride) ? seedOverride : await fetchSeedFresh(mediaId);
      const { status, body } = await fetchText(`/${city}/sources`, {
        query: { ...p, ...extra, enc: '2', seed },
        timeout: REQUEST_TIMEOUT_MS,
      });
      lastStatus = status;
      if (status === 401 && attempt < retries) {
        // Seed consumed server-side — a fresh one is fetched on the retry.
        throw new Error('HTTP 401 (seed consumed)');
      }
      if (status === 429 || status >= 500) throw new Error(`HTTP ${status}`);
      if (status !== 200 || !body) throw new Error(`HTTP ${status || 'empty'}`);
      const json = vidyDecrypt(body, seed, mediaId);
      const out = [];
      for (const s of (json.sources || [])) {
        if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
        // austin's quality field is a LANGUAGE (Hindi/English/Tamil/Telugu)
        const isLangQuality = /^(hindi|english|tamil|telugu|german|french|spanish|portuguese|japanese)$/i.test(String(s.quality || ''));
        const audioLang = isLangQuality ? String(s.quality) : (CITY_AUDIO[city] || []).join(', ') || '';
        out.push({
          url: s.url,
          quality: isLangQuality ? 'Auto' : normalizeQuality(s.quality),
          name: `Vidy ${city.charAt(0).toUpperCase() + city.slice(1)}`,
          city,
          audioLang: audioLang || undefined,
          subtitles: (json.subtitles || [])
            .filter((t) => t && typeof t.url === 'string' && t.url.startsWith('http'))
            .map((t) => ({ id: String(t.lang || t.language || 'en').slice(0, 8) || 'en', url: t.url, lang: String(t.lang || t.language || 'English') })),
        });
      }
      return out;
    } catch (e) {
      if (attempt >= retries || Date.now() > deadline) {
        const msg = String(e.message || e).slice(0, 80);
        console.log(`[vidy] ${city} failed: ${msg}`);
        sweepDiag.cityErrs.push(msg); // Task 416: feed the sweep-failure note
        return [];
      }
    }
  }
  return [];
}

// ── Anime leg (doc-accurate) — AniList id + episode, sub + dub ───────────────

// POST JSON helper (AniList GraphQL; got-scraping like the rest of the file).
async function postJson(url, body, timeout = 10000) {
  const gs = await getGs();
  const headers = { 'User-Agent': UA, 'Content-Type': 'application/json', 'Accept': 'application/json' };
  if (gs) {
    assertPublicProbeEntry(url); // Task 390: got rung carries the same entry policy
    const res = await gs.post(url, {
      headers, body: JSON.stringify(body),
      timeout: { request: timeout }, throwHttpErrors: false, http2: false,
    });
    assertPublicFinalHopUrl(res && res.url);
    return { status: res.statusCode, body: res.body };
  }
  const r = await guardedProbeFetch(url, {
    method: 'POST', headers, body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  return { status: r.status, body: await boundedFetchText(r) };
}

const anilistCache = new Map(); // key → { media, ts }
const animeSearchCache = new Map(); // normalized key title → { rows, ts }

async function anilistSearch(query) {
  const gql = `query($search: String){ Page(page:1, perPage:10){ media(type: ANIME, search:$search, sort:[SEARCH_MATCH, POPULARITY_DESC]){ id title{english romaji userPreferred} format episodes startDate{year} } } }`;
  const { status, body } = await postJson(ANILIST_GQL, { query: gql, variables: { search: query } });
  if (status !== 200) throw new Error(`anilist HTTP ${status}`);
  const json = JSON.parse(body);
  return json?.data?.Page?.media || [];
}

function scoreAniListAgainst(nameNorm, m) {
  let best = 0;
  for (const t of [m.title?.english, m.title?.romaji, m.title?.userPreferred]) {
    const tn = normalizeTitle(t);
    if (!tn) continue;
    if (tn === nameNorm) best = Math.max(best, 100);
    else if (tn.includes(nameNorm) || nameNorm.includes(tn)) {
      best = Math.max(best, Math.min(tn.length, nameNorm.length) / Math.max(tn.length, nameNorm.length) * 90);
    }
  }
  return best;
}

// Resolve the AniList media entry for a TMDB title (AniDoor's measured
// pattern: format-filtered title scoring, threshold 75). Season-aware: for
// TMDB S≥2 a "<name> season n" search runs first and entries carrying a
// matching season marker get a scoring bonus, because AniList models anime
// seasons as separate entries (TMDB S2E5 must map to the SEQUEL entry, not
// S1E5 of the original).
async function resolveAniListMedia(name, wantMovie, season) {
  const key = `${normalizeTitle(name)}|${wantMovie ? 'm' : 's'}|${Number(season) || 1}`;
  const hit = anilistCache.get(key);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.media;
  const allowed = wantMovie ? ANIME_MOVIE_FORMATS : ANIME_SERIES_FORMATS;
  const nameNorm = normalizeTitle(name);
  const mark = seasonMarkRe(Number(season));
  let media = null;
  try {
    const attempts = (Number(season) > 1) ? [`${name} season ${Number(season)}`, name] : [name];
    for (const q of attempts) {
      const rows = await anilistSearch(q);
      let bestScore = 0;
      for (const m of rows) {
        if (!allowed.has(String(m.format || ''))) continue;
        let s = scoreAniListAgainst(nameNorm, m);
        if (mark) {
          const tn = normalizeTitle([m.title?.english, m.title?.romaji, m.title?.userPreferred].filter(Boolean).join(' '));
          if (mark.test(tn)) s = Math.max(s, 96);
        }
        if (s > bestScore) { bestScore = s; media = m; }
      }
      if (media && bestScore >= 75) break;
      media = null; // fall through to the base-name attempt
    }
  } catch (e) {
    console.log(`[vidy] anilist resolve failed: ${String(e.message || e).slice(0, 80)}`);
  }
  anilistCache.set(key, { media, ts: Date.now() });
  if (anilistCache.size > 300) anilistCache.clear();
  return media;
}

// anime.vidy.st search — raw rows, cached per normalized key title (30 min).
// Healthy and fast; the sub/dub episode counts ride on each row.
async function searchAnimeRows(keyTitle) {
  const key = normalizeTitle(keyTitle);
  if (!key) return [];
  const hit = animeSearchCache.get(key);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.rows;
  try {
    const { status, body } = await fetchText(`${ANIME_SEARCH_BASE}/search`, {
      query: { keyword: keyTitle, page: 1 }, timeout: 8000,
    });
    if (status !== 200) throw new Error(`HTTP ${status}`);
    const json = JSON.parse(body);
    const rows = json?.results?.data || [];
    animeSearchCache.set(key, { rows, ts: Date.now() });
    if (animeSearchCache.size > 200) animeSearchCache.clear();
    return rows;
  } catch (e) {
    console.log(`[vidy] anime search failed: ${String(e.message || e).slice(0, 80)}`);
    return [];
  }
}

// Row picker — site-faithful (exact normalized title, else first row) with
// two guards: the requested type is preferred on prefix matches, and the
// literal first-row fallback only fires when the first normalized word is
// shared (a wrong-show card is worse than an honest zero).
function pickAnimeRow(rows, keyTitle, wantMovie, season) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const key = normalizeTitle(keyTitle);
  if (!key) return null;
  const norm = (r) => normalizeTitle(r.title);
  const wantType = wantMovie ? 'movie' : 'tv';
  let pick = null;
  // 1) for TMDB S≥2 prefer rows that carry the season marker on a matching
  //    base — MUST run before the exact-title step, because the base row
  //    exactly equals the AniList key title and would otherwise win (the
  //    measured Frieren case: base row 28 eps + separate "… Season 2" row).
  if (Number(season) > 1) {
    const re = seasonMarkRe(Number(season));
    if (re) {
      pick = rows.find((r) => {
        const t = norm(r);
        return re.test(t) && (t.startsWith(key) || key.startsWith(t.replace(re, ' ').trim()));
      });
    }
  }
  // 2) exact normalized title
  if (!pick) pick = rows.find((r) => norm(r) === key);
  // 3) prefix/contains match, preferring the requested type
  if (!pick) {
    const cand = rows.filter((r) => { const t = norm(r); return t && (t.startsWith(key) || key.startsWith(t)); });
    pick = cand.find((r) => String(r.type || '').toLowerCase() === wantType) || cand[0];
  }
  // 4) site's literal fallback (first row), gated on a shared first word
  if (!pick) {
    const fw = key.split(' ')[0];
    pick = rows.find((r) => norm(r).split(' ')[0] === fw) || null;
  }
  return pick || null;
}

// Tolerant anikoto payload parser (exported for unit tests). Measured shape:
// { mediaSources: { sources, subtitles }, details: { episodes } } — with
// alias fields accepted for self-healing (url|file|link, quality|label|…).
function parseAnikotoPayload(json, dub) {
  const ms = json?.mediaSources || json?.data?.mediaSources || {};
  const out = [];
  for (const s of (ms.sources || [])) {
    if (!s) continue;
    const url = s.url || s.file || s.link || s.source;
    if (typeof url !== 'string' || !url.startsWith('http')) continue;
    const quality = s.quality || s.label || s.resolution || '';
    out.push({
      url,
      quality: normalizeQuality(quality),
      name: `Vidy Anime ${dub ? 'DUB' : 'SUB'}`,
      city: 'anikoto',
      audioLang: dub ? 'English' : 'Japanese',
      subtitles: (ms.subtitles || [])
        .map((t) => t && {
          url: t.url || t.file || t.link,
          lang: String(t.lang || t.language || t.label || 'English'),
        })
        .filter((t) => t && typeof t.url === 'string' && t.url.startsWith('http'))
        .map((t) => ({ id: t.lang.slice(0, 8).toLowerCase() || 'en', url: t.url, lang: t.lang })),
    });
  }
  return out;
}

async function probeAnikoto(providerId, episode, dub, deadline) {
  try {
    const { status, body } = await fetchText('/anikoto/sources-id', {
      query: { providerId, episodeId: episode || 1, dub },
      timeout: REQUEST_TIMEOUT_MS,
    });
    if (status !== 200 || Date.now() > deadline) return [];
    const rows = parseAnikotoPayload(JSON.parse(body), dub);
    // Empty-marker bookkeeping (200-with-empty = the measured platform gate).
    if (rows.length === 0) anikotoEmptyUntil = Date.now() + ANIKOTO_EMPTY_TTL_MS;
    else anikotoEmptyUntil = 0; // upstream filled — probe freely again
    return rows;
  } catch (e) {
    console.log(`[vidy] anikoto(${dub ? 'dub' : 'sub'}) failed: ${String(e.message || e).slice(0, 80)}`);
    return [];
  }
}

function isRateLimited() {
  return Date.now() < sweepCooldownUntil;
}

// ── Public entry ─────────────────────────────────────────────────────────────
// getStreams({ tmdbId, mediaType, season, episode, title, year, imdbId, altTitle, isAnime })
// → [{ url, quality, name, city, audioLang, subtitles }]
async function getStreams(opts) {
  const {
    tmdbId, mediaType = 'movie', season, episode,
    title, year, imdbId, altTitle, isAnime = false,
  } = opts || {};
  sweepDiag.seedErrs = []; sweepDiag.cityErrs = []; // fresh tally per sweep
  if (!tmdbId) return [];
  if (vidyEgressMode() !== 'direct') console.log(`[vidy] alternate egress armed (${vidyEgressMode()}): ${vidyProxyLogTag()}`); // Task 416c/417 — host only, never credentials

  // Cooldown fast-path: serve the last good sweep for this media key instead
  // of a silent zero (Task 263 — the cooldown cap is 60s, well inside the
  // playlist-host lifetime; the wrapper re-wraps subs/proxy per request).
  const cacheKey = sweepCacheKey({ tmdbId, mediaType, season, episode });
  if (isRateLimited()) {
    const hit = sweepCache.get(cacheKey);
    if (hit) {
      console.log(`[vidy] cooldown — serving ${hit.rows.length} cached row(s) (${Math.round((sweepCooldownUntil - Date.now()) / 1000)}s left)`);
      return hit.rows;
    }
    return []; // honest fast-zero when nothing was ever fetched for this key
  }
  // Task 476 relay-budget law: the builtin relay is a FREE public worker that
  // rate-limits per client IP (measured live: {"error":"rate_limited"} after a
  // burst; window > 90s). The source monitor sweeps every source every ~5min
  // and each sweep costs seed+N city calls — left unbounded it pins the
  // budget so REAL users' sweeps land 429s. Under the builtin relay (no
  // operator egress armed), sweep STARTS are spaced ≥ RELAY_SWEEP_GAP_MS
  // apart; users in between ride the stale-serve cache, and a cache-less
  // request in the gap is an honest fast-zero (same shape as the cooldown
  // fast-path above). Operator-armed VIDY_RELAY_URL/VIDY_PROXY_URL/direct
  // egress is NOT throttled (their budget is the operator's own).
  // The gap applies ONLY during the post-boot cold-cache window — that is
  // where the damage was measured (every deploy restarts the instance, the
  // in-memory sweepCache empties, and the monitor's first full pass would
  // burst ~10 titles × ~7 relay calls and pin the free worker's ~hourly
  // budget before any real user arrives). After BOOT_GRACE_MS the cache is
  // warm (the monitor's fixed basket rides cached rows at zero relay cost)
  // and real users' new-title queries flow without standing down — a user
  // landing in a post-monitor gap shipped honest zeros for their title, the
  // exact failure the first prod verify caught (query 80s after the monitor's
  // sweep → stand-down → 0 vidy cards while status said up).
  const inBootGrace = Date.now() - MODULE_LOAD_AT < BOOT_GRACE_MS;
  if (inBootGrace && Date.now() < relayPreferredUntil && !vidyRelayPrefix() && !vidyProxyUrl()) {
    const since = Date.now() - lastRelaySweepStartAt;
    if (since < RELAY_SWEEP_GAP_MS) {
      const hit = sweepCache.get(cacheKey);
      if (hit) {
        console.log(`[vidy] relay budget — serving ${hit.rows.length} cached row(s) (${Math.round((RELAY_SWEEP_GAP_MS - since) / 1000)}s until the next relay sweep)`);
        return hit.rows;
      }
      console.log(`[vidy] relay budget — standing down ${Math.round((RELAY_SWEEP_GAP_MS - since) / 1000)}s (no cached rows for this key)`);
      return [];
    }
  }
  if (inBootGrace && Date.now() < relayPreferredUntil && !vidyRelayPrefix() && !vidyProxyUrl()) lastRelaySweepStartAt = Date.now();
  // Task 476 happy-path freshness: the sweepCache was only read by the
  // cooldown/gap guards — every NORMAL user query re-swept all cities
  // (~7-13 relay calls), and the measured prod behavior was exactly that:
  // two identical Dark Knight queries 5 minutes apart = first 13 vidy cards,
  // second ZERO (the relay window had re-closed). A sweep younger than
  // SWEEP_FRESH_MS is now served WITHOUT touching the relay — the wrapper
  // itself declares ~10-minute playlist lifetimes, so this is the same
  // staleness trade the cooldown stale-serve already makes. Players that
  // re-resolve on every play and the 5-minute monitor now cost ZERO relay
  // calls for any title swept in the last 10 minutes.
  const freshHit = sweepCache.get(cacheKey);
  if (freshHit && Date.now() - freshHit.ts < SWEEP_FRESH_MS) {
    console.log(`[vidy] fresh cache (${Math.round((Date.now() - freshHit.ts) / 1000)}s old) — serving ${freshHit.rows.length} row(s) without a sweep`);
    return freshHit.rows;
  }
  const deadline = Date.now() + SWEEP_DEADLINE_MS;

  const baseParams = {
    title: title || '',
    mediaType: mediaType === 'movie' ? 'movie' : 'tv',
    year: year || undefined,
    totalSeasons: mediaType === 'tv' ? undefined : undefined, // site sends it when known; TMDB total is not required (city responses resolve without it)
    episodeId: Number(episode) || 1,   // measured: the site sends 1/1 for movies too
    seasonId: Number(season) || 1,
    tmdbId: Number(tmdbId),
    imdbId: imdbId || undefined,
    ...(altTitle ? { altTitle } : {}),
  };

  const results = [];
  const seenUrls = new Set();
  const pushAll = (rows) => {
    for (const r of rows) {
      if (seenUrls.has(r.url)) continue;
      seenUrls.add(r.url);
      results.push(r);
    }
  };

  // Anime PRIMARY — the doc's /anime/{anilistId}/{episode} route, mirrored:
  // AniList entry (id + English title) → anime.vidy.st search → anikoto
  // sources-id for SUB (dub=false) and DUB (dub=true) separately. Episode
  // defaults to 1 per the doc; search rows carry sub/dub episode counts, so
  // a zero-count side is skipped without burning an anikoto call.
  // The leg is SKIPPED while the anikoto empty-marker is fresh (its upstream
  // has answered 200-empty platform-wide since Task 249; each skip saves 2
  // wecollege window calls — the marker expires every 30min so self-healing
  // stays fast). City fallback below always runs.
  if (isAnime && title && Date.now() >= anikotoEmptyUntil) {
    try {
      const seasonNum = Number(season) || 1;   // doc: missing season defaults to 1
      const episodeNum = Number(episode) || 1; // doc: missing episode defaults to 1
      const wantMovie = mediaType !== 'tv';
      const media = await resolveAniListMedia(title, wantMovie, seasonNum);
      const keyTitle = media
        ? (media.title?.english || media.title?.romaji || media.title?.userPreferred || title)
        : title;
      const animeRows = await searchAnimeRows(keyTitle);
      const pick = pickAnimeRow(animeRows, keyTitle, wantMovie, seasonNum);
      const beforeCount = results.length;
      if (pick) {
        const providerId = String(pick.slug || '').split('/')[0];
        const subCount = Number(pick.sub) || 0;
        const dubCount = Number(pick.dub) || 0;
        if (providerId && (subCount > 0 || dubCount > 0)) {
          const jobs = [];
          if (subCount > 0) jobs.push(probeAnikoto(providerId, episodeNum, false, deadline));
          if (dubCount > 0) jobs.push(probeAnikoto(providerId, episodeNum, true, deadline));
          const anikotoRows = await Promise.all(jobs);
          pushAll(anikotoRows.flat());
        }
        console.log(`[vidy] anikoto leg: provider=${providerId || 'none'} ep=${episodeNum} sub=${Number(pick?.sub) || 0} dub=${Number(pick?.dub) || 0} → ${results.length - beforeCount} row(s)`);
      }
    } catch (animeErr) {
      // The doc-accurate leg must never kill the city fallback — any failure
      // here (AniList down, search shape change, parser edge) falls through
      // to the city sweep below (measured-working TMDB-TV route).
      console.log(`[vidy] anime leg failed (falling back to cities): ${String(animeErr?.message || animeErr).slice(0, 80)}`);
    }
  } else if (isAnime && title) {
    console.log(`[vidy] anikoto leg skipped (empty-marker fresh ${Math.round((anikotoEmptyUntil - Date.now()) / 1000)}s) — city fallback`);
  }

  // City sweep — the doc's /movie/{tmdbId} + /tv/{tmdbId}/{s}/{e} routes;
  // for anime it is the FALLBACK while the anikoto upstream answers empty
  // (measured: Jujutsu Kaisen S1E1 2160p through TMDB-TV ids), so anime
  // cards keep flowing and self-heal to the doc-accurate leg upstream.

  // Wave 1 — primary cities in batches of 4. ONE seed for the whole sweep
  // (Task 263: seeds no longer need per-city minting; parallel-race 401s are
  // absorbed by probeCity's fresh-seed retry). A failed seed mint still lets
  // every city try its own inline fetch on the retry path.
  const sweepSeed = await fetchSeedFresh(tmdbId).catch((e) => {
    sweepDiag.seedErrs.push(String(e?.message || e).slice(0, 80)); // Task 416 note feed
    return null;
  });
  const primaryRows = [];
  for (let i = 0; i < PRIMARY_CITIES.length; i += BATCH_SIZE) {
    if (i > 0 && Date.now() < deadline) await sleep(BATCH_DELAY_MS);
    if (Date.now() > deadline || isRateLimited()) break;
    const batch = PRIMARY_CITIES.slice(i, i + BATCH_SIZE);
    const rows = await Promise.all(batch.map((c) => probeCity(c, baseParams, tmdbId, deadline, sweepSeed)));
    primaryRows.push(...rows.flat());
    if (isRateLimited()) break; // window gone — stop digging
  }
  pushAll(primaryRows);

  // Wave 2 — bonus audio servers, only when wave 1 delivered AND the sweep
  // is still early enough (the 429 budget is shared; hammering a throttled
  // upstream poisons every later request for minutes). The sweep seed rides
  // along; retries fetch fresh ones when it hits its 30s ttl mid-wave.
  // Task 476 ZERO-FALLBACK: when every primary city answered honest-empty
  // (window NOT throttled) the sweep gets ONE extended batch (the first
  // BATCH_SIZE cities — dallas/nashville/austin/munich). Measured live:
  // Arcane S1E1 answered "No streams available" on ALL SIX primaries while
  // the SITE itself played it via nashville — gating the bonus wave on
  // primary success ships zero where the site plays. The one-batch cap keeps
  // the throttle protection (a poisoned window still never runs all ten).
  const zeroFallback = primaryRows.length === 0 && results.length === 0 && !isRateLimited();
  if ((primaryRows.length > 0 || zeroFallback) && (zeroFallback || Date.now() - (deadline - SWEEP_DEADLINE_MS) < EXTENDED_ENTRY_MS)) {
    const extendedList = zeroFallback ? EXTENDED_CITIES.slice(0, BATCH_SIZE) : EXTENDED_CITIES;
    if (zeroFallback) console.log('[vidy] primary wave empty (window healthy) — one fallback batch of bonus cities');
    await sleep(BATCH_DELAY_MS);
    for (let i = 0; i < extendedList.length; i += BATCH_SIZE) {
      if (Date.now() > deadline || isRateLimited()) break;
      const batch = extendedList.slice(i, i + BATCH_SIZE);
      const rows = await Promise.all(batch.map((c) => probeCity(c, baseParams, tmdbId, deadline, sweepSeed)));
      pushAll(rows.flat());
      if (isRateLimited()) break;
      if (i + BATCH_SIZE < extendedList.length) await sleep(BATCH_DELAY_MS);
    }
  }

  if (results.length > 0) {
    noteSweepSuccess();
    lastSweepNote = null; // healed — the status note must never outlive the truth
    sweepCachePut(cacheKey, results);
  } else {
    // Task 416: honest zero — compose the why from the observed failures so
    // the /status row can explain itself (403 block pages vs timeouts).
    const errs = [...sweepDiag.seedErrs, ...sweepDiag.cityErrs];
    if (errs.length > 0) {
      const c403 = errs.filter((x) => /HTTP 403/.test(x)).length;
      const cTimeout = errs.filter((x) => /timeout/i.test(x)).length;
      const cOther = errs.length - c403 - cTimeout;
      const parts = [];
      if (c403) parts.push(`${c403}× HTTP 403`);
      if (cTimeout) parts.push(`${cTimeout}× timeout`);
      if (cOther) parts.push(`${cOther}× other`);
      const proxyTag = vidyProxyLogTag(); // Task 416c/417: the note must say WHICH egress was refused
      // Task 417: the note is capped at 260 by noteSweepFailure (and 300 on
      // monitor restore) — the template MUST fit ≤300 chars or the actionable
      // tail (the env fix) is silently cut. Measured: both branches ≤284.
      const note = proxyTag
        ? `vidy's API (api.wecollege.net) refuses this egress (${vidyEgressMode()}: ${proxyTag}) — ${parts.join(', ')}; the same request works from other networks. Fix: try another VIDY_RELAY_URL/VIDY_PROXY_URL or ask vidy's operators to whitelist it.`
        : `vidy's API (api.wecollege.net) refuses every egress — direct AND the builtin cors.eu.org relay — ${parts.join(', ')}; the same request works from other networks. Fix: set VIDY_RELAY_URL or VIDY_PROXY_URL in the Render env, or ask vidy's operators to whitelist these ranges.`;
      noteSweepFailure(note);
    }
  }

  return results;
}

module.exports = { getStreams, vidyDecrypt, normalizeQuality, parseAnikotoPayload, pickAnimeRow, seasonMarkRe, resolveAniListMedia, sweepCacheKey, sweepCache, getLastSweepNote, _proxyInternals: { vidyProxyUrl, vidyRelayPrefix, vidyEgressMode, vidyProxyLogTag, fetchText, isCfBlockResponse, vidyRelayState, EXTENDED_CITIES, PRIMARY_CITIES } };
