// src/nuvio/vidly.cjs — Task 357 revival backend for cineby (filmu.in dead).
//
// WHY: embed.filmu.in 301s EVERY path (incl. /api/singularity-*) to
// vidly.pro, which serves a Next.js SPA — the Task 258 filmu chain is dead
// (prod evidence: '[filmu] got-scraping error on embed.filmu.in: RequestError'
// on every probe, cineby 0/4 titles). The family's embed player now lives at
// vidly.pro/embed/{movie,tv}/... and its API moved to a SEALED-TOKEN
// protocol, reverse-engineered 2026-10-26 from the public embed bundle
// (chunks app/(embed)/movie/[tmdbId]/page-*.js + 259-*.js), every step
// verified live:
//
//   1. GET https://vidly.pro/embed/movie/{tmdbId}
//         (tv: /embed/tv/{tmdbId}/{s}/{e} — verified 200)
//      → Next.js SSR flight payload (self.__next_f.push fragments) carries
//        the player props: {"media":{kind,tmdbId,season,episode},
//        "sealed":"v1.<b64url>","token":"<id>.<hex>"}
//   2. sealed = AES-free stream cipher (bundle function `ta`, key string
//        "vY7#qL2!mZ9@wK4$" verbatim from chunk 259): 12-byte nonce prefix +
//        ciphertext; 4 key words derived FNV-1a-style (0x1000193) from the
//        NONCE bytes; quarter-round keystream byte-per-4. Decodes to
//        {"provider":{id,label,tag},"servers":[{id,label,tag}…]}.
//   3. GET /api/sources?kind=movie|tv&provider={serverId}&t={token}&tmdb={id}
//        [&s={s}&e={e} for tv]
//      → ANOTHER v1. sealed payload → decodes to {provider, servers, streams:
//        [{url, type:'hls', quality:'1080p', label:'Edge #1', subtitles:[]}]}
//      Server catalogs DIFFER per kind (movie: singularity/flux… carry the
//        HD masters; tv: prism 7 streams for BB S1E1, evion/pulse/volt/citadel
//        1-2 each) — the per-page sealed list is authoritative.
//   4. Finals are absolute HLS masters on the filmu-family CDNs
//      (img.rousav.tech — verified playable DIRECT: bare curl 200 #EXTM3U,
//      1080p dual-audio EN/HI + embedded subtitle group, Inception).
//
// The task355 V2a/R14 sweep rules apply: every body read here is BOUNDED
// (bounded-read.cjs), and the got-scraping rung carries Chrome headers +
// Referer https://vidly.pro/.

const BOUNDED = require('../utils/bounded-read.cjs');
// Task 394 (audit-cf-run1 same-class residue): entry+final-hop egress policy
// for this module's upstream rungs (guardedProbe — the sibling shape every
// Task-390-D file imports).
const { assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');
const { boundedGotText } = BOUNDED;

const EMBED_BASE = process.env.VIDLY_EMBED_BASE || 'https://vidly.pro';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const REFERER = `${EMBED_BASE}/`;
const CALL_TIMEOUT_MS = Number(process.env.VIDLY_TIMEOUT_MS || 7000);
// Task 363: the EMBED page fetch gets its own cap — measured windows where
// vidly.pro answers Render in 815ms but 8-15s in slow weather (2026-10-27:
// BOTH egresses timed out at 7s while the page still returned 200 eventually
// — a whole-run zero purely from the cap, not from an upstream refusal). 12s
// rides the slow class; the walk's remaining budget still adapts via left().
const EMBED_TIMEOUT_MS = Number(process.env.VIDLY_EMBED_TIMEOUT_MS || 12000);
// per-server /api/sources — SEQUENTIAL with a small gap: measured (Task 357
// merged-round RE) that vidly's edge fails concurrent /api/sources calls from
// one IP (10-parallel AND 4-parallel waves returned empty bodies for every
// server while the near-sequential isolated chain always succeeded). The
// site's own player calls one server at a time on click — we mirror that.
// Early-exit once enough streams landed; the sealed server order is the
// site's own priority (singularity/Edge first).
const SERVER_GAP_MS = Number(process.env.VIDLY_GAP_MS || 300);
// Task 359 (user: "cineby cards look thin — deepen the server-pool coverage"):
// the pool deepens by NOT stopping at the first server's streams. The token
// budget is the real limiter, so the walk now MINTS FRESH EMBED TOKENS
// (re-fetch the embed page — exactly what the site's player does on every
// click) and keeps walking the sealed server list across token generations
// until ENOUGH_STREAMS or the deadline. Each token still only serves its
// measured ~1-2 calls; the mint budget just buys more generations.
const ENOUGH_STREAMS = Number(process.env.VIDLY_ENOUGH || 14);
// token budget (measured, Task 357): a fresh embed token serves only ~1-2
// successful /api/sources calls — further calls with the SAME token 404 (the
// site's player calls exactly ONE server per click). NEVER reuse a token
// across chain runs (the caller's empty-retry re-roll must mint a fresh
// token — no cache).
const MAX_EMPTY_SERVERS = Number(process.env.VIDLY_MAX_EMPTY || 4);
// Task 363: 6 mints = full pool coverage. The measured sealed list carries
// 7 servers (singularity/prism/flux/pulse/volt/nimbus/citadel); the old 4
// mint budget capped the walk at ~5 distinct servers even in perfect weather.
const MAX_EMBED_MINTS = Number(process.env.VIDLY_MINTS || 6);
// whole-chain deadline: return whatever landed before the caller's race cap
const CHAIN_DEADLINE_MS = Number(process.env.VIDLY_DEADLINE_MS || 27000);

function log(...a) { if (process.env.DEBUG_SCRAPERS) console.log('[vidly]', ...a); }

// ─── sealed-payload cipher (byte-exact port of the bundle's `ta`) ───────────
const SEALED_KEY = 'vY7#qL2!mZ9@wK4$';

function b64bytes(e) {
  const bin = Buffer.from(e, 'base64').toString('binary');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function decodeSealed(sealed) {
  if (!sealed || !sealed.startsWith('v1.')) throw new Error('bad sealed payload');
  const t = b64bytes(sealed.slice(3));
  const s = t.subarray(0, 12);
  const n = t.slice(12);
  (function (e, t) {
    let [s, n, l, a] = (function (e) {
      const t = [];
      for (let s = 0; s < 4; s++) {
        let n = (0x811c9dc5 ^ 0x9e3779b9 * s) >>> 0;
        for (let e = 0; e < SEALED_KEY.length; e++) n = Math.imul(n ^ SEALED_KEY.charCodeAt(e), 0x1000193) >>> 0;
        for (let t = 0; t < e.length; t++) n = Math.imul(n ^ e[t], 0x1000193) >>> 0;
        t.push(n);
      }
      return t;
    })(t);
    let r = 0;
    for (let t = 0; t < e.length; t++) {
      if ((3 & t) === 0) {
        l >>>= 0; a >>>= 0;
        let w = (s >>> 0) + (n >>> 0) | 0;
        s = n ^ n >>> 9;
        n = l + (l << 3) | 0;
        l = (l = l << 21 | l >>> 11) + (w = w + (a = a + 1 | 0) | 0) | 0;
        r = w >>> 0;
      }
      e[t] ^= r >>> (3 & t) * 8 & 255;
    }
  })(n, s);
  return JSON.parse(new TextDecoder().decode(n));
}

// ─── flight-payload extraction ──────────────────────────────────────────────
// Task 363: the embed page migrated to RSC flight REFERENCES — measured live
// 2026-10-27 the props now read "sealed":"$15" (a pointer) instead of the
// inline v1. payload; the real payload sits on its own flight TEXT row
// `15:T<hexlen>,v1.<payload>` on a line boundary of the joined stream. The
// inline regex found nothing → "no player props" → whole-run zero. Resolve
// $N references by locating that row; the token gets the same treatment
// defensively (it is still inline today, but it is the same props object).
function flightRowValue(blob, n) {
  // RSC text row: `N:T<hexlen>,<payload>` — the declared length IS the payload
  // length (measured: 15:T16403 → 91139 chars decrypts clean; a greedy
  // capture over-runs into the next row `12:[...]` and corrupts the cipher
  // tail). Slice exactly; rows sit on \n boundaries in the joined stream.
  const rowRe = new RegExp(`(?:^|\\n)${n}:T([0-9a-f]+),`);
  const rowM = rowRe.exec(blob);
  if (!rowM) return null;
  const len = parseInt(rowM[1], 16);
  if (!Number.isFinite(len) || len <= 0) return null;
  return blob.substr(rowM.index + rowM[0].length, len);
}
function extractPlayerProps(html) {
  // Join the SSR flight fragments (JSON-string literals inside
  // self.__next_f.push([1,"…"])) then regex the joined blob — the verified
  // extraction path (Task 357 live RE).
  const frags = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    try { frags.push(JSON.parse(m[1])); } catch { /* skip malformed fragment */ }
  }
  const blob = frags.join('');
  let sealed = blob.match(/"sealed":"(v1\.[A-Za-z0-9_-]+)"/);
  if (!sealed) {
    const refM = blob.match(/"sealed":"\$(\d+)"/);
    const val = refM ? flightRowValue(blob, refM[1]) : null;
    if (val && val.startsWith('v1.')) sealed = [val, val];
  }
  let token = blob.match(/"token":"([^"]+)"/);
  if (!token) {
    const refM = blob.match(/"token":"\$(\d+)"/);
    const val = refM ? flightRowValue(blob, refM[1]) : null;
    if (val) token = [val, val];
  }
  if (!sealed || !token) return null;
  return { sealed: sealed[1], token: token[1] };
}

// ─── guarded upstream calls ─────────────────────────────────────────────────
async function fetchText(url, { plainFirst = false, timeoutMs } = {}) {
  const cap = timeoutMs || CALL_TIMEOUT_MS;
  // Task 394 (audit-cf-run1 same-class residue): both rungs dialed bare. ONE
  // entry assert here covers BOTH rungs — an EGRESS_PRIVATE refusal must
  // never fall through to the next rung (a refusal is final, the Task-390
  // HiAnime law); it propagates to the caller's failure path. The plain rung
  // also final-hop-checks the response it adopts.
  assertPublicProbeEntry(url);
  // Task 359 measured A/B on the /api/sources route (same URL, same minute):
  // got-scraping → 404 {"error":"Not found"} while plain fetch AND curl →
  // 200 sealed payload. The API route rejects got-scraping's generated
  // header set (the embed PAGE still needs it — CF-fronted). plainFirst
  // flips the rung order for the API calls; the embed page keeps
  // got-scraping primary.
  if (plainFirst) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': CHROME_UA, Referer: REFERER, Accept: 'application/json,text/html,*/*' },
        signal: AbortSignal.timeout(cap),
      });
      assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
      const body = r.ok ? await BOUNDED.boundedFetchText(r) : '';
      if (r.ok && body) return body;
      log(`plain-fetch ${url.split('?')[0]} → ${r.status}${body ? ' (body dropped)' : ''}`);
    } catch (e) { log(`plain-fetch error ${url.split('?')[0]}: ${String(e.message).slice(0, 90)}`); }
  }
  // got-scraping primary (Chrome TLS — the embed is CF-fronted), bounded read
  const { statusCode, body, url: finalUrl } = await boundedGotText(url, {
    headers: { 'User-Agent': CHROME_UA, Referer: REFERER, Accept: 'text/html,application/json,*/*' },
    timeout: { request: cap },
    throwHttpErrors: false, http2: false,
  });
  // Task 394: the got rung redirect-follows too — the adopted final hop must
  // also be public (r.url rides boundedGotBuffer's return shape).
  assertPublicFinalHopUrl(finalUrl);
  if (statusCode && statusCode >= 400) { log(`fetch ${url.split('?')[0]} → ${statusCode}`); return ''; }
  if (!body) log(`fetch ${url.split('?')[0]} → empty body (status ${statusCode})`);
  return body || '';
}

// Task 359: tokenDead distinguishes "the token's budget ran out" (empty/non-sealed
// response — the measured 404 shape) from "this server genuinely has nothing"
// (a VALID sealed envelope with zero streams). The walk mints a fresh token on
// tokenDead and keeps going instead of miscounting it as an empty server.
async function fetchSourcesForServer(serverId, kind, tmdbId, season, episode, token) {
  const q = new URLSearchParams({ kind, provider: serverId, t: token, tmdb: String(tmdbId) });
  if (kind === 'tv') { q.set('s', String(season || 1)); q.set('e', String(episode || 1)); }
  const url = `${EMBED_BASE}/api/sources?${q}`;
  try {
    const body = await fetchText(url, { plainFirst: true });
    if (!body || !body.startsWith('v1.')) {
      log(`server ${serverId}: non-sealed response (${String(body).slice(0, 60)}) — token budget spent`);
      return { streams: [], tokenDead: true };
    }
    const dec = decodeSealed(body);
    const streams = Array.isArray(dec && dec.streams) ? dec.streams : [];
    return { streams: streams.filter(s => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url)), tokenDead: false };
  } catch (e) {
    log(`server ${serverId}: ${e?.message || e}`);
    return { streams: [], tokenDead: true };
  }
}

function qualityRank(q) {
  const m = String(q || '').match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/4k|2160/i.test(String(q))) return 2160;
  return 0; // 'Auto' sorts below concrete heights
}

// ─── public contract (filmu.cjs getStreams shape) ───────────────────────────
async function getStreams(tmdbId, mediaType, season, episode /* , preloaded */) {
  const t0 = Date.now();
  const left = () => CHAIN_DEADLINE_MS - (Date.now() - t0);
  try {
    const kind = mediaType === 'tv' ? 'tv' : 'movie';
    const embedUrl = kind === 'tv'
      ? `${EMBED_BASE}/embed/tv/${tmdbId}/${season || 1}/${episode || 1}`
      : `${EMBED_BASE}/embed/movie/${tmdbId}`;
    // FRESH token every run — token budget is ~1-2 calls (header note); a
    // reused token 404s everything after its budget.
    const html = await fetchText(embedUrl, { timeoutMs: EMBED_TIMEOUT_MS });
    if (!html) { console.log('[vidly] embed page empty for', tmdbId); return []; }
    const props = extractPlayerProps(html);
    if (!props) { console.log('[vidly] no player props in flight payload for', tmdbId); return []; }
    let sealedData;
    try {
      sealedData = decodeSealed(props.sealed);
    } catch (e) {
      console.log('[vidly] sealed decode failed:', e?.message || e);
      return [];
    }
    const ids = (sealedData.servers || []).map(s => s.id).filter(Boolean);
    if (!ids.length) return [];
    log(`tmdb=${tmdbId} kind=${kind} servers=[${ids.join(',')}] left=${left()}ms`);

    // SEQUENTIAL (the player's own one-server-per-click pattern). Task 359
    // deep walk: when a call comes back token-dead (the measured ~1-2 call
    // GLOBAL budget per token — measured again 2026-10-26: 3 tokens died in
    // 6 calls), MINT A FRESH EMBED TOKEN and ADVANCE to the next server —
    // the token budget is global, not per-server, so retrying the SAME
    // server on a fresh token just spends the new token's calls without
    // adding a new server's streams. Each mint buys one fresh server probe;
    // coverage spans mint generations. Empty-but-sealed servers still
    // respect MAX_EMPTY_SERVERS.
    const mintToken = async () => {
      const html2 = await fetchText(embedUrl, { timeoutMs: EMBED_TIMEOUT_MS });
      if (!html2) return null;
      const props2 = extractPlayerProps(html2);
      if (!props2 || !props2.token) return null;
      return props2.token;
    };
    const lists = [];
    let collected = 0;
    let empties = 0;
    const walkStats = { called: 0, tokenDead: 0, mints: 0, empty: 0, sealed: 0 };
    // Task 363: the sealed envelope ITSELF carries the default provider's
    // streams (measured: 6 rows — 1080p/720p/480p across the signed edge
    // relays, full url/quality/label shape). The old walk discarded them and
    // spent token calls re-fetching the same server's list via /api/sources.
    // Ship them FIRST — zero calls, zero token spend, instant depth; the `seen`
    // dedup below merges any overlap with the later per-server probes.
    const sealedStreams = (Array.isArray(sealedData.streams) ? sealedData.streams : [])
      .filter(s => s && typeof s.url === 'string' && /^https?:\/\//.test(s.url));
    if (sealedStreams.length) {
      lists.push(sealedStreams);
      collected += sealedStreams.length;
      walkStats.sealed = sealedStreams.length;
      log(`sealed row ships ${sealedStreams.length} stream(s) free`);
    }
    let mintBudget = MAX_EMBED_MINTS - 1; // the first embed load above was mint #1
    let idx = 0;
    // Task 363: the sealed row's streams belong to the default provider —
    // probing that same server via /api/sources would spend a token call
    // re-fetching the list we already shipped for free. Skip it.
    const freeServer = sealedStreams.length ? sealedData.provider?.id : null;
    while (idx < ids.length) {
      if (left() < 3000 || collected >= ENOUGH_STREAMS || empties >= MAX_EMPTY_SERVERS) break;
      const id = ids[idx];
      if (id && id === freeServer) { idx++; continue; }
      const r = await fetchSourcesForServer(id, kind, tmdbId, season, episode, props.token);
      walkStats.called++;
      if (r.tokenDead) {
        walkStats.tokenDead++;
        if (mintBudget <= 0) { log(`mint budget spent after ${MAX_EMBED_MINTS} tokens`); break; }
        const fresh = await mintToken();
        if (!fresh) { log('embed re-mint returned nothing'); break; }
        mintBudget--; walkStats.mints++;
        props.token = fresh;
        log(`token dead — minted fresh (mint ${MAX_EMBED_MINTS - mintBudget}/${MAX_EMBED_MINTS}), advancing to next server`);
        idx++; continue; // the budget is global per token — spend the fresh one on a NEW server
      }
      idx++;
      lists.push(r.streams);
      if (r.streams.length) { collected += r.streams.length; empties = 0; }
      else { empties++; walkStats.empty++; }
      if (collected < ENOUGH_STREAMS && left() >= 3000) {
        await new Promise(r => setTimeout(r, SERVER_GAP_MS));
      }
    }
    const out = lists;
    const seen = new Set();
    const streams = [];
    for (const list of out) {
      for (const s of list) {
        if (seen.has(s.url)) continue;
        seen.add(s.url);
        const q = String(s.quality || 'Auto').replace(/\s*HLS\s*$/i, '').trim() || 'Auto';
        streams.push({
          url: s.url,
          quality: q,
          type: 'm3u8',
          // Finals verified playable DIRECT (bare 200; segments are MPEG-TS in
          // .png anti-download naming); the UA/Referer ship defensively.
          headers: { 'User-Agent': CHROME_UA, Referer: REFERER },
          ...(s.label ? { title: String(s.label) } : {}),
        });
      }
    }
    streams.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
    // Task 359 observability: ONE always-on summary line per chain run — the
    // walk detail stays DEBUG-gated, but the prod log must answer "why thin"
    // without a redeploy (walked vs token-dead vs mint-budget shapes).
    console.log(`[vidly] ${streams.length} stream(s) for tmdb=${tmdbId} ${kind} @${Date.now() - t0}ms — walk: servers=${ids.length} sealed=${walkStats.sealed} called=${walkStats.called} tokenDead=${walkStats.tokenDead} mints=${walkStats.mints} empty=${walkStats.empty} deadline=${left() < 1000}`);
    return streams;
  } catch (e) {
    console.error(`[vidly] getStreams error: ${e?.message || e}`);
    return [];
  }
}

module.exports = { getStreams, decodeSealed, extractPlayerProps };
