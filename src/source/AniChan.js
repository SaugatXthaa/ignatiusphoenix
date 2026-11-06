// src/source/AniChan.js
// anichan.net — anime with sub/dub HLS streams (up to 1080p)
//
// ══ 2026-10-13 RE (Task 259) — THIRD constant rotation, bundle-measured ══
// CF wall on the prod egress LIFTED (session mints 200 again — the Task 257
// "allanime IP-block" verdict was weather, katdrama precedent). But the
// servers route answers the Task 208 soft-gate signature (200 {"servers":[]}
// on all 4 combos): chunk 7621-0af6096d6d01f758.js now carries X-Wk
// k="e0f57fa5" (was 98f5a548) and the P⊕I pair rotated with it
// (I="+T+vxHNovMhrFRUhfSCkfkl6ddSxETpTTON7ThqbLos=",
// b="HbG/7KBQPwGap3ObWFNnH6O0EceBnoKZknNl4OZcCzU="). R(t) derivation measured
// UNCHANGED: AES key = HMAC-SHA256(b64(I)⊕b64(b), n), plaintext = AES-GCM(iv
// =d.i, ct=d.d) — only the literals moved.
//
// ══ 2026-10-07 RE (Task 208) — SECOND constant rotation, A/B-proven live ══
// Prod /debug/source showed the Task 162 signature again: search/session/
// episodes all fine, servers endpoint answers PLAINTEXT {"servers":[]} on a
// fresh session for all 4 category×tier combos. Fresh bundle diff (chunk
// 7621-ffc5dd84f4be2b07) found the rotation: X-Wk k="6be19f72"→"98f5a548",
// XOR consts I/O rotated; P⊕I → HMAC-SHA256(·, n) → AES-GCM structure and
// ALL call-site params/headers/session shape UNCHANGED. Measured A/B (same
// fresh-session rounds, scripts/task208_anichan_verify.mjs): new header →
// 20 servers (sub 4+6, dub 5+5, Frieren ep1); old header → 0 everywhere.
// The servers route soft-gates a wrong X-Wk with 200 {"servers":[]} (no
// error) — that's the whole failure class. Episodes route (l() helper) sends
// NO X-Wk at all → unaffected. Turnstile: session POST still accepts token
// "" (mint works); the site now fetches /site-config for turnstileSiteKey —
// if a real token ever becomes mandatory, the mint gate log will say so.
//
// ══ 2026-10-03 RE (Task 162) — site API migration, full reverse-engineering ══
// The old integration returned servers=0 because anichan.to changed EVERYTHING:
//
//   1. ID SCHEME: the site no longer accepts real AniList IDs. It now runs its
//      own internal numeric IDs (Frieren: AniList 209860 vs anichan 154587).
//      /api/watch/episodes?anilistId=<anilistId> returns {"episodes":0} for
//      real AniList IDs. Internal IDs come from the site's own /search HTML
//      (/anime/{internalId}/{slug} links).
//   2. SERVERS PARAMS: episode= → ep=, type= → category=, plus a REQUIRED
//      tier=fast|rest (the site fires both; without tier → {"servers":[]}).
//   3. ENCRYPTED RESPONSE: with valid params+session the servers endpoint
//      answers {"v":1,"i":<b64 iv>,"d":<b64 ct>} — AES-256-GCM. Key =
//      HMAC-SHA256(P ⊕ I, n) where n comes from the session POST and P/I are
//      constants in the site bundle (chunk 7621). Plaintext = {servers:[...]}.
//   4. X-Wk header: static "6be19f72" (sha256 prefix of P⊕I) on watch APIs.
//   5. Session: POST /api/watch/session {token:""} (Turnstile token may be
//      empty) → anichan_ws cookie + {ok, exp, mode, n}. Cookie scopes /api/watch.
//      NOTE: server tuples look one-shot per session (replaying the same
//      ep/category/tier on a used session degrades to {"servers":[]}) — we
//      mint a FRESH session per resolution instead of caching cookies.
//   6. Watch URLs: /watch/{id} is dead; pages now live at
//      /anime/{internalId}/{slug}/{ep}.
//
// VERIFIED LIVE (Task 162): Frieren ep1 → 11 unique servers across sub+dub
// (anikoto/aniwatchtv/megaplay/kaa/echovideo/vidhawk), multi-language WEBVTT
// subs, 1080p master.m3u8 through c.toroplay.cymru (signed, plays direct).
//
// Stream URLs (absolute toroplay wrappers, or legacy relative /api/watch/m3u8)
// are routed through /proxy with forceHls — the proxy buffers the m3u8 and
// rewrites any relative variant/segment URLs. Subtitles: WEBVTT tracks are
// shipped as Stremio subtitle entries; .ass-only tracks are skipped.
//
// ══ 2026-11-06 RE (Task 481 r2) — egress IP-reputation gate, measured ══
// The site is FULLY ALIVE and this adapter's flow is FULLY CORRECT — the
// owner reported "anichan is completely working" (true on residential IPs)
// and a sandbox-egress run of the exact flow (scripts/task481_anichan_probe.mjs)
// succeeded first try: chunk heal → mint → search (26 links) → episodes 28
// → servers envelope DECRYPTED (6 servers). Production (Render egress) ran
// 23/24 monitor probes DOWN the same day, then flipped UP in a clean-IP
// window and the SAME code delivered 4/5 titles (16/4/5/12 streams) — the
// gate is the session-mint IP-reputation class, INTERMITTENT by IP weather,
// not a code defect and not a hard block. No code path lifts an upstream IP
// gate; the honest lever is operator-owned alternate egress:
// ANICHAN_PROXY_URL | EGRESS_PROXY_URL (below, the vidy Task-416c shape).
// Free CORS relays are NOT viable here: cors.eu.org 429 rate-limited,
// corsproxy.io 401 (keyed now), codetabs 522 — measured the same day, and
// header-filtering relays break the session-cookie flow anyway.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { webcrypto } from 'node:crypto';
// Task 390 (audit-cf-run1: got-tier AniChan): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const BASE = 'https://anichan.to';
const ANILIST_GQL = 'https://graphql.anilist.co';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// Task 301 (measured 2026-10-20): the X-Wk header value AND the AES key
// material ROTATE with the site's frontend deploys — the pinned pair went
// stale (every /servers call answered 200 {"servers":[]}, the silent-gate
// class). Runtime values below; when the site rotates again, healSiteKeys()
// re-extracts them from the site's own frontend chunk (self-healing — no
// code edit needed), with these measured values as the fallback seed.
// Task 481 r2 (measured 2026-11-06): seed refresh to the CURRENT bundle
// (chunk 7621-b1ea616ea66494ab.js; X-Wk const O; k/b pair read via =G(k),G(b))
// — the previous seeds predate another site rotation, so every cold boot
// burned a full heal cycle (servers-empty → chunk scan → re-mint → retry)
// before its first working resolution. Values verified end-to-end from
// egress: mint → episodes 28 (dub) → servers envelope decrypted, 6 servers.
const XWK_SEED = '9b80a6b7';
const AC_P_SEED = Buffer.from('Mxbkd/TEtk9wVh1fzX7ClqwG70t/9thN4fyj14OqK/c=', 'base64');
const AC_I_SEED = Buffer.from('0fggdbI3Rs5YnBAo85LAWxUp6B/dxKS+m55lK/qXA7U=', 'base64');
let XWK = XWK_SEED;
let AC_P = AC_P_SEED;
let AC_I = AC_I_SEED;
let AC_XOR = xorKeys(AC_P, AC_I);
function xorKeys(a, b) {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
}

// ── Task 481 r2 — operator egress lane (the vidy Task-416c shape) ──
// ANICHAN_PROXY_URL | EGRESS_PROXY_URL → got-scraping proxyUrl: a real
// CONNECT tunnel, so POST + Set-Cookie survive (unlike header-filtering CORS
// relays). Precedence ANICHAN_PROXY_URL > EGRESS_PROXY_URL > direct.
// Fail-open law identical to vidy 416c: unset or malformed → null → direct
// egress, exactly the 1.9.275 behavior. Armed → absolute precedence: every
// anichan.to rung rides the proxy (the AniList GQL rung stays direct — it is
// not gated and needs no lane). Proxy URLs may carry credentials — never
// logged.
function anichanProxyUrl() {
  const raw = String(process.env.ANICHAN_PROXY_URL || process.env.EGRESS_PROXY_URL || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch { return null; }
}
// ── Self-healing key extraction (Task 301) ──
// The site's watch chunk (the one carrying 'anichan_ws_exp') declares the
// X-Wk value and the k/b AES seed pair as minified consts. When a servers
// round comes back empty or the envelope decrypt fails, we re-extract the
// CURRENT values from the frontend and keep going — survives future rotations.
const HEAL_TTL_MS = 6 * 60 * 60 * 1000;
let _healedAt = 0;
let _healing = null;
async function healSiteKeys() {
  if (Date.now() - _healedAt < HEAL_TTL_MS) return false;
  if (_healing) return _healing;
  _healing = (async () => {
    try {
      const { gotScraping } = await import('got-scraping');
      const proxyUrl = anichanProxyUrl();
      assertPublicProbeEntry(`${BASE}/`);
      const home = await gotScraping.get(`${BASE}/`, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        timeout: { request: 12000 }, throwHttpErrors: false, http2: false,
        ...(proxyUrl ? { proxyUrl } : {}),
      });
      assertPublicFinalHopUrl(home && home.url);
      if (home.statusCode !== 200) return false;
      // Task 304: the site alternates between the nested build-id layout
      // (/_next/static/<buildid>/chunks/<name>.js — Task 301 era) and the
      // classic layout (/_next/static/chunks/<name>.js — measured 2026-10-21,
      // the revert that silently broke the heal: chunks list = 0 → no scan →
      // stale keys forever). Accept BOTH (middle segment optional).
      const chunks = [...String(home.body).matchAll(/\/_next\/static\/(?:[a-z0-9-]+\/)?chunks\/[a-z0-9-]+\.js/gi)]
        .map(m => `${BASE}${m[0]}`);
      const unique = [...new Set(chunks)].slice(0, 16);
      const found = null;
      for (const chunkUrl of unique) {
        try {
          assertPublicProbeEntry(chunkUrl);
          const res = await gotScraping.get(chunkUrl, {
            headers: { 'User-Agent': UA },
            timeout: { request: 12000 }, throwHttpErrors: false, http2: false,
            ...(proxyUrl ? { proxyUrl } : {}),
          });
          assertPublicFinalHopUrl(res && res.url);
          if (res.statusCode !== 200) continue;
          const js = String(res.body);
          if (!js.includes('anichan_ws_exp')) continue; // not the watch chunk
          const healed = extractKeysFromChunk(js);
          if (healed) {
            XWK = healed.xwk;
            AC_P = healed.p;
            AC_I = healed.i;
            AC_XOR = xorKeys(AC_P, AC_I);
            _healedAt = Date.now();
            console.log(`[AniChan] site keys healed from chunk (xwk=${XWK.slice(0, 2)}…) `);
            return true;
          }
          break; // watch chunk found but extraction failed — don't scan further
        } catch { /* next chunk */ }
      }
      return false;
    } catch { return false; }
  })().finally(() => { _healing = null; });
  return _healing;
}
function extractKeysFromChunk(js) {
  try {
    // X-Wk: the header object references a minified const — {"X-Wk":Ab}
    const xwkRef = js.match(/["']X-Wk["']\s*[:}]\s*(\w+)/) || js.match(/["']X-Wk["'][^\w]{0,4}(\w+)/);
    let xwk = null;
    if (xwkRef) {
      const nm = xwkRef[1].replace(/[:}]/g, '');
      const v = js.match(new RegExp('\\b' + nm.replace(/[$]/g, '\\$') + '\\s*=\\s*"([0-9a-f]{6,16})"'));
      if (v) xwk = v[1];
    }
    if (!xwk) {
      // structural fallback: a bare 8-hex const anywhere in the watch chunk
      const v = js.match(/\b([0-9a-f]{8})\b(?=[,;])/);
      if (v) xwk = v[1];
    }
    // k/b pair: the decrypt fn reads G(k),G(b) — two base64 32-byte consts
    const pairRef = js.match(/=G\((\w+)\)\s*,\s*\w+=G\((\w+)\)/);
    let p = null, i = null;
    if (pairRef) {
      const pk = pairRef[1], pi = pairRef[2];
      const vk = js.match(new RegExp('\\b' + pk.replace(/[$]/g, '\\$') + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
      const vi = js.match(new RegExp('\\b' + pi.replace(/[$]/g, '\\$') + '\\s*=\\s*"([A-Za-z0-9+/]{40,50}={0,2})"'));
      if (vk && vi) { p = Buffer.from(vk[1], 'base64'); i = Buffer.from(vi[1], 'base64'); }
    }
    if (xwk && p && i && p.length === 32 && i.length === 32) return { xwk, p, i };
    return null;
  } catch { return null; }
}

const SERVERS_TIERS = ['fast', 'rest'];

const normalize = (s) => (s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

// ─── Session bootstrap (fresh per resolution — one-shot server tuples) ───
async function mintSession() {
  try {
    const { gotScraping } = await import('got-scraping');
    const proxyUrl = anichanProxyUrl();
    assertPublicProbeEntry(`${BASE}/api/watch/session`);
    const res = await gotScraping.post(`${BASE}/api/watch/session`, {
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: BASE, Referer: `${BASE}/` },
      body: JSON.stringify({ token: '' }),
      timeout: { request: 15000 },
      throwHttpErrors: false,
      http2: false,
      ...(proxyUrl ? { proxyUrl } : {}),
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return null;
    let body = null;
    try { body = JSON.parse(res.body); } catch { return null; }
    let setCookies = res.headers['set-cookie'] || [];
    if (typeof setCookies === 'string') setCookies = [setCookies];
    let cookie = null;
    for (const sc of setCookies) {
      const m = String(sc).match(/anichan_ws=([^;]+)/);
      if (m) { cookie = m[1]; break; }
    }
    if (!cookie) return null;
    const exp = Number(body?.exp) || 0;
    return { cookie, n: body?.n ? String(body.n) : '', exp };
  } catch { return null; }
}

async function decryptServersEnvelope(env, n) {
  try {
    const subtle = webcrypto.subtle;
    const enc = new TextEncoder();
    const hmacKey = await subtle.importKey('raw', AC_XOR, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await subtle.sign('HMAC', hmacKey, enc.encode(String(n)));
    const aesKey = await subtle.importKey('raw', mac, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = await subtle.decrypt(
      { name: 'AES-GCM', iv: Buffer.from(env.i, 'base64') },
      aesKey,
      Buffer.from(env.d, 'base64'),
    );
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { return null; }
}

// GET a watch API with the anichan_ws cookie + X-Wk. Returns parsed JSON or
// { __status } marker objects so callers can distinguish failure modes.
async function apiGet(path, session) {
  const { gotScraping } = await import('got-scraping');
  const proxyUrl = anichanProxyUrl();
  try {
    assertPublicProbeEntry(`${BASE}${path}`);
    const res = await gotScraping.get(`${BASE}${path}`, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json',
        'X-Wk': XWK,
        ...(session?.cookie && { Cookie: `anichan_ws=${session.cookie}` }),
        'Sec-Fetch-Site': 'same-origin',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Dest': 'empty',
      },
      timeout: { request: 15000 },
      throwHttpErrors: false,
      followRedirect: true,
      http2: false, // Avoid GOAWAY errors from AniChan's HTTP/2 server
      ...(proxyUrl ? { proxyUrl } : {}),
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return { __status: res.statusCode, __body: String(res.body).slice(0, 120) };
    try { return JSON.parse(res.body); } catch { return null; }
  } catch { return null; }
}

const isSessionRejected = (r) => r && r.__status === 401 && String(r.__body || '').includes('"session"');

// ─── Internal-ID resolution (the ONLY IDs the watch APIs accept now) ───
// Search the site itself: /search?q= → /anime/{internalId}/{slug} links.
async function resolveViaAniChanSearch(name) {
  try {
    const { gotScraping } = await import('got-scraping');
    const proxyUrl = anichanProxyUrl();
    assertPublicProbeEntry(`${BASE}/search?q=${encodeURIComponent(name)}`);
    const res = await gotScraping.get(`${BASE}/search?q=${encodeURIComponent(name)}`, {
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      timeout: { request: 10000 }, throwHttpErrors: false, http2: false,
      ...(proxyUrl ? { proxyUrl } : {}),
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return null;
    // Parse /anime/{anilistId}/{slug} links from HTML
    const matches = [...res.body.matchAll(/\/anime\/(\d+)\/([a-z0-9-]+)/gi)];
    if (matches.length === 0) return null;
    // Convert to media shape {id, title}
    return matches.map(m => ({
      id: parseInt(m[1]),
      title: { romaji: m[2].replace(/-/g, ' '), english: m[2].replace(/-/g, ' ') },
    }));
  } catch { return null; }
}

// AniList is only used to derive ALTERNATE title spellings to retry the site
// search with (its IDs are no longer usable by the anichan APIs).
async function resolveAniListTitles(name) {
  const query = `
    query($search: String) {
      Page(page: 1, perPage: 5) {
        media(type: ANIME, search: $search, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
          title { romaji english }
        }
      }
    }`;
  try {
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry(ANILIST_GQL);
    const res = await gotScraping.post(ANILIST_GQL, {
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query, variables: { search: name } }),
      timeout: { request: 15000 }, throwHttpErrors: false,
      http2: false, // Avoid GOAWAY errors
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return [];
    const data = JSON.parse(res.body);
    const out = [];
    for (const m of data?.data?.Page?.media || []) {
      for (const t of [m.title?.english, m.title?.romaji]) if (t) out.push(t);
    }
    return [...new Set(out)];
  } catch { return []; }
}

function scoreMedia(mediaList, name) {
  const nameNorm = normalize(name);
  const firstName = nameNorm.split(' ')[0];
  let bestMedia = null;
  let bestScore = 0;
  for (const m of mediaList || []) {
    const titles = [m.title?.english, m.title?.romaji].filter(Boolean);
    for (const t of titles) {
      const tNorm = normalize(t);
      if (!tNorm) continue;
      let score = 0;
      if (tNorm === nameNorm) score = 100;
      else if (tNorm.includes(nameNorm) || nameNorm.includes(tNorm)) {
        score = Math.min(tNorm.length, nameNorm.length) / Math.max(tNorm.length, nameNorm.length) * 90;
      }
      // First-word equality — resolves sequel/spelling variants the
      // containment rule misses (e.g. "Frieren: Beyond Journey's End" vs the
      // slug "frieren beyond journey s end": "journeys" vs "journey s").
      else if (firstName && firstName.length >= 4 && tNorm.split(' ')[0] === firstName) {
        score = 65 + Math.min(15, firstName.length);
      }
      if (score > bestScore) { bestScore = score; bestMedia = m; }
    }
  }
  return { bestMedia, bestScore };
}

async function resolveInternalId(name) {
  // Primary: the site's own search (its IDs are the only accepted ones).
  let { bestMedia, bestScore } = scoreMedia(await resolveViaAniChanSearch(name), name);
  if (bestMedia && bestScore >= 60) return bestMedia.id;

  // Retry with alternate spellings from AniList (romaji/english variants).
  for (const alt of (await resolveAniListTitles(name)).slice(0, 4)) {
    if (normalize(alt) === normalize(name)) continue;
    const retry = scoreMedia(await resolveViaAniChanSearch(alt), alt);
    if (retry.bestMedia && retry.bestScore >= 60) return retry.bestMedia.id;
  }
  return bestMedia && bestScore >= 60 ? bestMedia.id : null;
}

export class AniChan extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anichan';
    this.label = 'AniChan';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja, CountryCode.en];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 5 * 60 * 1000; // 5min — stream URLs have time-limited tokens
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Step 1: Resolve the site's INTERNAL id (AniList IDs return episodes:0)
    const anilistId = await resolveInternalId(name);
    if (!anilistId) {
      // Task 207: the zero path was SILENT (no logging anywhere) — prod
      // telemetry couldn't tell a search rot from a session rot. Log the gate.
      console.log(`[AniChan] no internal id for "${name}" (search rot or score gate)`);
      return [];
    }

    // Fresh session per resolution — server tuples degrade to {"servers":[]}
    // when replayed against an already-used session (measured live, Task 162).
    let session = await mintSession();
    if (!session) { console.log('[AniChan] session mint failed (watch/session gate)'); return []; }

    // Step 2: Episodes + dub availability
    let epData = await apiGet(`/api/watch/episodes?anilistId=${anilistId}`, session);
    if (isSessionRejected(epData)) {
      session = (await mintSession()) || session;
      epData = await apiGet(`/api/watch/episodes?anilistId=${anilistId}`, session);
    }
    if (!epData || epData.__status) {
      // Task 207: diagnose — status code + whether the envelope class moved
      console.log(`[AniChan] episodes gate: ${epData ? 'HTTP ' + epData.__status + ' ' + String(epData.__body || '').slice(0, 80) : 'empty/parse fail'} (anilistId=${anilistId})`);
      return [];
    }
    if (!epData.episodes) { console.log(`[AniChan] episodes=0 for anilistId=${anilistId} (wrong id or show delisted)`); return []; }

    const epNum = tmdbId.season ? (tmdbId.episode || 1) : 1;
    const dubAvailable = epData.dubAvailable === true;

    // Step 3: Streams — category sub (+"dub" when available) × tier fast|rest.
    // Without tier= the endpoint answers {"servers":[]} (Task 162 RE).
    const results = [];
    const seenUrls = new Set();
    const types = dubAvailable ? ['sub', 'dub'] : ['sub'];

    for (const type of types) {
      let gotAny = false;
      for (const tier of SERVERS_TIERS) {
        let data = await apiGet(`/api/watch/servers?anilistId=${anilistId}&ep=${epNum}&category=${type}&tier=${tier}`, session);
        if (isSessionRejected(data)) {
          session = (await mintSession()) || session;
          data = await apiGet(`/api/watch/servers?anilistId=${anilistId}&ep=${epNum}&category=${type}&tier=${tier}`, session);
        }
        // Task 301: empty tuple (stale X-Wk/keys class) or envelope decrypt
        // failure → try ONE self-heal from the site's frontend chunk, then
        // re-mint and retry this tier once. Seed values cover the common case;
        // this path covers the site's next key rotation without a code edit.
        const staleGate = !data || data.__status || (Array.isArray(data?.servers) && data.servers.length === 0);
        if (staleGate && (await healSiteKeys())) {
          session = (await mintSession()) || session;
          data = await apiGet(`/api/watch/servers?anilistId=${anilistId}&ep=${epNum}&category=${type}&tier=${tier}`, session);
        }
        // Task 207: surface the server-gate shape — plaintext {"servers":[]}
        // (entitlement/session gate), 4xx body, or envelope-decrypt failure
        // were all indistinguishable in prod telemetry before this log.
        if (!data) console.log(`[AniChan] servers ${type}/${tier}: parse/envelope fail`);
        else if (data.__status) console.log(`[AniChan] servers ${type}/${tier}: HTTP ${data.__status} ${String(data.__body || '').slice(0, 80)}`);
        else if (Array.isArray(data.servers) && data.servers.length === 0) console.log(`[AniChan] servers ${type}/${tier}: empty tuple (session one-shot consumed or entitlement gate)`);
        // {"v":1,i,d} encrypted envelope → AES-GCM decrypt with session n
        if (data?.v === 1) data = await decryptServersEnvelope(data, session.n);
        const servers = Array.isArray(data?.servers) ? data.servers : [];
        if (servers.length) gotAny = true;

        for (const server of servers) {
          if (!server.stream) continue;

          // Build absolute stream URL
          const streamUrl = server.stream.startsWith('http')
            ? server.stream
            : `${BASE}${server.stream}`;
          if (seenUrls.has(streamUrl)) continue;
          seenUrls.add(streamUrl);

          let parsed;
          try { parsed = new URL(streamUrl); } catch { continue; }

          // Determine audio label and country codes
          const audioLabel = type === 'dub' ? 'DUB' : 'SUB';
          const countryCodes = type === 'dub'
            ? [CountryCode.multi, CountryCode.en]
            : [CountryCode.multi, CountryCode.ja];

          // WEBVTT external subtitles (skip .ass — not renderable by Stremio)
          const subtitles = (server.subtitles || [])
            .filter(s => s?.url && /\.vtt(\?|$)/i.test(s.url))
            .map(s => ({
              url: s.url.startsWith('http') ? s.url : `${BASE}${s.url}`,
              language: (s.language || s.label || 'en').slice(0, 3).toLowerCase(),
            }));

          // NuvioExtractor routes this URL through /proxy with forceHls=1.
          // toroplay master.m3u8 variant URLs are absolute; any relative
          // segment URLs are rewritten by the proxy's m3u8 rewriter.
          results.push({
            url: parsed,
            format: Format.hls,
            meta: {
              countryCodes,
              title: `${title} (AniChan ${audioLabel} · ${server.label || server.name || 'server'})`,
              sourceId: this.id,
              sourceLabel: this.label,
              height: 1080,
              ...(subtitles.length && { subtitles }),
              nuvioProvider: true,
              nuvioForceHls: true,
            },
          });
        }
      }
      // Both tiers for this category came back empty → one bounded re-session
      // retry (mirrors the old "intermittent session gate" behaviour).
      if (!gotAny) {
        const fresh = await mintSession();
        if (fresh) {
          session = fresh;
          for (const tier of SERVERS_TIERS) {
            let data = await apiGet(`/api/watch/servers?anilistId=${anilistId}&ep=${epNum}&category=${type}&tier=${tier}`, session);
            if (data?.v === 1) data = await decryptServersEnvelope(data, session.n);
            for (const server of Array.isArray(data?.servers) ? data.servers : []) {
              if (!server.stream) continue;
              const streamUrl = server.stream.startsWith('http') ? server.stream : `${BASE}${server.stream}`;
              if (seenUrls.has(streamUrl)) continue;
              seenUrls.add(streamUrl);
              let parsed;
              try { parsed = new URL(streamUrl); } catch { continue; }
              const audioLabel = type === 'dub' ? 'DUB' : 'SUB';
              results.push({
                url: parsed,
                format: Format.hls,
                meta: {
                  countryCodes: type === 'dub' ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
                  title: `${title} (AniChan ${audioLabel} · ${server.label || server.name || 'server'})`,
                  sourceId: this.id,
                  sourceLabel: this.label,
                  height: 1080,
                  nuvioProvider: true,
                  nuvioForceHls: true,
                },
              });
            }
          }
        }
      }
    }

    return results;
  }
}
