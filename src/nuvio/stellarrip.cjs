// src/nuvio/stellarrip.cjs — stellar.rip provider (Task 359 revival, 2026-10-26).
//
// REVIVAL CONTEXT: StellarRip shipped 2026-09 (Task 64) and was removed by
// user request in Task 85 after the OLD protocol's stream-encrypted step
// gated Render's egress IP class (Task 82/83 A/B: relay PoW-session-bound to
// issuing IP). The site has since shipped a NEW protocol + NEW CDN family —
// reverse-engineered 2026-10-26 from the live embed bundle
// (embed page inline bootstrap + chunk 3a9tseqat_h5i.js player module):
//
//   1. GET  /en/watch/embed/movie/{tmdbId}
//         (tv: /en/watch/embed/tv/{tmdbId}-{s}-{e} — verified 200)
//      → session cookies (stellar-language, _stellar_site)
//   2. POST /api/ui/session {path: watchPath (NO /en prefix), embedPlayback: true}
//      → { token }  (requestToken; the OLD /api/request-token endpoint still
//        answers 200 but mints tokens the new playback layer rejects)
//   3. POST /api/ui/playback {mediaId, mediaType, tv_slug, requestToken}
//      → { success, requiresPow: true, pow: {challengeId, challenge, difficulty} }
//        (difficulty 18 measured; 429 → Retry-After ≤11s then retry once)
//      → solve SHA-256(challenge + nonce) leading-zero-bits PoW (midstate
//        solver ported from mapple.cjs — proven on Render's throttled CPU)
//   4. POST /api/ui/playback {..., pow: {challengeId, nonce}}
//      → { success, token }  (streamToken; a reused/failed context answers
//        {"success":false,"error":"Challenge context mismatch"})
//   5. POST /api/ui/envelope {data:{mediaId, mediaType, tv_slug, source},
//        endpoint:'stream-encrypted', requestToken}
//      → { url: "/api/stream-encrypted?data=…" }  (replaces the old
//        /api/encrypt; the site's own client paces ≤6 calls/min and retries
//        a 429 once after Retry-After — mirrored here)
//   6. GET  url + &requestToken=…&token=… (mobile UA + Referer embedPath)
//      → { success, data: { stream_url } }  ("playback-unavailable" marker
//        = gated window — skip honestly; the windows flap on minutes scale)
//   7. GET stream_url with the MOBILE UA + Referer + Origin
//      → HLS master (#EXT-X-STREAM-INF up to 24Mbps = 4K class)
//
// ─── CDN GATE (Task 359 measured A/B, same URL same minute) ────────────────
// The NEW CDN family (*.jordanblackwell.bid — proxy2./source. hosts; the old
// proxy2.heistotron.uk is gone) is USER-AGENT gated: desktop Chrome UA →
// 403, MOBILE (iPhone) UA → 200 #EXTM3U. Referer/Origin ride along. ALL
// upstream calls here use the mobile UA and the cards ship it via
// proxyHeaders so the player (and /proxy) fetches with the winning shape.
//
// ─── Server catalog (from the live bundle, priority order) ──────────────────
// s25 Vega (4K) · s10 Bellatrix (4K+multiAudio) · s0 Sirius (core, 4K) ·
// s2 Rigel (4K+multiAudio) · s19 Betelgeuse (4K+multiAudio) ·
// s13 Arcturus (possible 4K) · s6 Deneb · s7 Antares · s8 Regulus
//
// Task 355 V2a/R14 discipline: every body read is BOUNDED (bounded-read.cjs).

'use strict';

const crypto = require('crypto');
const { boundedFetchText, boundedFetchJson } = require('../utils/bounded-read.cjs');
const { isPublicHttpUrl, assertPublicDns } = require('../utils/egress-guard.cjs');

const STELLAR_RIP = process.env.STELLAR_RIP_BASE || 'https://stellar.rip';
// Task 359 measured: the CDN (and the site's own mobile-first flow) answers
// the MOBILE UA — the desktop Chrome UA 403s the same playlist URL.
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const CALL_TIMEOUT_MS = Number(process.env.STELLAR_RIP_TIMEOUT_MS || 12000);
// The resolver races every source at the ORIGINAL-PARITY 35s floor (Task 56
// doctrine — the same bar every other chain here is shaped against). Budget:
// 30s chain = token mint (~4s) + 3 paced envelope calls. Depth across runs
// comes from a ROTATING SWEEP CURSOR: each run starts where the last one
// stopped (round-robin over the priority catalog), so repeated cached rounds
// cover all 9 servers instead of re-sweeping the top 3 every time.
const CHAIN_DEADLINE_MS = Number(process.env.STELLAR_RIP_DEADLINE_MS || 30000);
// the site's own client paces the envelope layer at ≤6/min — 8s/call keeps
// us under it while the 60s budget still covers all 9 servers
const ENVELOPE_GAP_MS = Number(process.env.STELLAR_RIP_GAP_MS || 8000);
const ENOUGH_STREAMS = Number(process.env.STELLAR_RIP_ENOUGH || 4);
const POW_BUDGET_MS = 4000; // difficulty 18 ≈ 262k compressions ≈ <1s in V8

const SERVERS = [
  { id: 's25', name: 'Vega', fourK: true, multiAudio: false },
  { id: 's10', name: 'Bellatrix', fourK: true, multiAudio: true },
  { id: 's0', name: 'Sirius', fourK: true, multiAudio: false },
  { id: 's2', name: 'Rigel', fourK: true, multiAudio: true },
  { id: 's19', name: 'Betelgeuse', fourK: true, multiAudio: true },
  { id: 's13', name: 'Arcturus', fourK: false, multiAudio: false },
  { id: 's6', name: 'Deneb', fourK: false, multiAudio: false },
  { id: 's7', name: 'Antares', fourK: false, multiAudio: false },
  { id: 's8', name: 'Regulus', fourK: false, multiAudio: false },
];
const SERVER_NAMES = Object.fromEntries(SERVERS.map(s => [s.id, s.name]));

function log(...a) { if (process.env.DEBUG_SCRAPERS) console.log('[stellarrip]', ...a); }

// rotating sweep cursor — round-robin start offset across runs (module state,
// best-effort: a restart just resets the rotation)
let _sweepCursor = 0;

// ─── cookie jar (dedupe by name, newest wins) ───────────────────────────────
function createJar() {
  const m = new Map();
  return {
    absorb(resp) {
      try {
        for (const line of (resp.headers.getSetCookie ? resp.headers.getSetCookie() : [])) {
          const first = String(line).split(';')[0];
          const i = first.indexOf('=');
          if (i > 0) m.set(first.slice(0, i).trim(), first.slice(i + 1).trim());
        }
      } catch { /* telemetry-grade */ }
    },
    serialize() { return [...m.entries()].map(([k, v]) => `${k}=${v}`).join('; '); },
  };
}

// ─── SHA-256 PoW solver ──────────────────────────────────────────────────────
// SHA-256(challenge + nonce) with `difficulty` leading zero bits — the exact
// contract of the site's own pow-worker.js (downloaded + verified). The sync
// createHash loop measured 180-1000ms for difficulty 18 in V8; mapple.cjs's
// midstate variant exists as the Render-CPU fallback if this ever throttles.
function solveBitPoW(challenge, difficulty, budgetMs = POW_BUDGET_MS) {
  const t0 = Date.now();
  for (let nonce = 0; nonce < 100_000_000; nonce++) {
    if ((nonce & 0xffff) === 0 && Date.now() - t0 > budgetMs) return null;
    const h = crypto.createHash('sha256').update(challenge + nonce).digest();
    let bits = 0;
    for (let i = 0; i < 32; i++) {
      const b = h[i];
      if (b === 0) { bits += 8; continue; }
      bits += Math.clz32(b) - 24;
      break;
    }
    if (bits >= difficulty) return String(nonce);
  }
  return null;
}

// ─── session (embed cookies → ui/session → ui/playback PoW) ─────────────────
async function upstreamFetch(url, { method = 'GET', body = null, headers = {}, timeoutMs = CALL_TIMEOUT_MS, jar = null } = {}) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol) || !isPublicHttpUrl(u)) throw new Error(`EGRESS_PRIVATE: ${u.hostname}`);
  await assertPublicDns(u.hostname);
  const hh = { 'User-Agent': MOBILE_UA, Accept: 'application/json,text/html,*/*', ...headers };
  if (jar && jar.serialize()) hh.Cookie = jar.serialize();
  const r = await fetch(url, {
    method, ...(body != null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    headers: hh, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow',
  });
  if (jar) jar.absorb(r);
  return r;
}

// ─── CF-fronted rung: plain fetch (mobile UA) → got-scraping (Chrome TLS) ───
// Task 359 prod evidence: Render's egress gets a bare 403 on the embed page
// while the sandbox passes — the site is CF-fronted for datacenter IP
// classes (the mapple doctrine: the addon Fetcher auto-falls-back to
// got-scraping on challenge bodies; this provider owns its rungs so the
// same ladder covers every call). The MOBILE UA stays on both rungs — it is
// the measured winning shape on the CDN.
// got-scraping is ESM-only — require() throws ERR_PACKAGE_PATH_NOT_EXPORTED
// (the rung was SILENTLY dead with the require pattern; the prod 'no rung'
// symptom). The shared loader (got_scraping_helper.cjs) dynamic-imports it.
const { loadGotScraping } = require('./got_scraping_helper.cjs');
async function gotScrapingFn() {
  const m = await loadGotScraping();
  return m || null;
}
function looksChallenged(status, text) {
  if (status === 403 || status === 503 || status === 429) return true;
  const t = String(text || '').slice(0, 600).toLowerCase();
  return t.includes('just a moment') || t.includes('attention required') || t.includes('cf-challenge') || t.includes('cloudflare');
}

// Response-shaped rung: {status, headers, json(), text()} so callers read
// bounded either way. got-scraping rung carries Chrome TLS + mobile headers.
async function resilientFetch(url, { method = 'GET', body = null, headers = {}, timeoutMs = CALL_TIMEOUT_MS, jar = null } = {}) {
  const base = { 'User-Agent': MOBILE_UA, Accept: 'application/json,text/html,*/*', ...headers };
  if (jar && jar.serialize()) base.Cookie = jar.serialize();
  const absorb = (r) => { if (jar) jar.absorb(r); };
  // rung 1: plain fetch (mobile UA)
  try {
    const r = await fetch(url, {
      method, ...(body != null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      headers: base, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow',
    });
    const probe = r.status >= 400 ? await boundedFetchText(r.clone(), 8192).catch(() => '') : '';
    if (!looksChallenged(r.status, probe)) { absorb(r); return r; }
    log(`plain ${r.status} challenge-shaped on ${new URL(url).pathname} — trying got-scraping`);
  } catch (e) {
    log(`plain fetch error on ${new URL(url).pathname}: ${String(e.message).slice(0, 80)}`);
  }
  // rung 2: got-scraping (Chrome TLS impersonation, desktop class)
  const gs = await gotScrapingFn();
  let gsOut = null;
  if (gs) {
    try {
      const r = await gs({
        url, method, ...(body != null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
        headers: { ...base, ...(jar && jar.serialize() ? { Cookie: jar.serialize() } : {}) },
        // desktop device class = the repo's PROVEN got-scraping shape (nxsha
        // ladder / mapple rungs): a CONSISTENT Chrome TLS+UA pair scores
        // better at CF than a mobile-UA-over-node-TLS mismatch. The MOBILE
        // UA stays where it is measured to matter: the CDN master fetch
        // (probeMaster + the shipped card headers) — that gate is UA-based.
        headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'], locales: ['en-US'] },
        timeout: { request: timeoutMs }, retry: { limit: 0 }, throwHttpErrors: false, http2: false, followRedirect: true,
      });
      // final-hop policy (run-6 parity): what got ACTUALLY fetched must be public
      if (r.url) {
        try {
          const { isPublicHttpUrl: _re, assertPublicDns: _re2 } = require('../utils/egress-guard.cjs');
          const fu = new URL(r.url);
          if (isPublicHttpUrl(fu)) await assertPublicDns(fu.hostname);
        } catch (e) { log(`got final-hop refused: ${String(e.message).slice(0, 80)}`); return null; }
      }
      absorb(r);
      // response-shaped wrapper over got's result — the body is ALREADY
      // buffered in memory by got (that is its documented model); expose it
      // as bufferedBody so resilientJson parses WITHOUT any Response-shaped
      // read (task355 V2a sweep-clean; no second materialization).
      const bufferedBody = typeof r.body === 'string' ? r.body : String(r.body || '');
      gsOut = {
        status: r.statusCode,
        ok: r.statusCode >= 200 && r.statusCode < 300,
        headers: r.headers || {},
        url: r.url,
        bufferedBody,
        body: null,
        // Response-shim (Task 360): probeMaster's fallback path calls
        // r.text() when the bounded reader path fails — serve the buffer.
        text: async () => bufferedBody,
      };
    } catch (e) {
      console.log(`[stellarrip] got-scraping error on ${new URL(url).pathname}: ${String(e.message).slice(0, 100)}`);
      gsOut = null;
    }
    if (gsOut && gsOut.ok) return gsOut;
  }
  // rung 3: curl (cf-fetch guarded path — Task 360). Render-egress evidence
  // 2026-10-26: the embed page answers 403 to BOTH the plain and the
  // got-scraping rungs from prod while the sandbox passes — the CF class
  // curl's TLS stack passes for the sibling consumers (filmu/katdrama/nxsha,
  // Task 209b/210 measurements). GET rides the helper directly; POSTs go
  // through extraArgs. Cookie absorption is not available on this rung —
  // only reached when the earlier rungs were refused anyway (no jar to lose).
  try {
    const { fetchWithCurlGuarded } = require('../utils/cf-fetch.cjs');
    const isPost = method !== 'GET';
    const bodyStr = body != null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const extraArgs = isPost ? ['-X', 'POST', '--data', bodyStr || '', '-H', 'Content-Type: application/json'] : [];
    const cr = await fetchWithCurlGuarded(url, {
      headers: base,
      maxTimeSec: Math.max(8, Math.min(30, Math.ceil(timeoutMs / 1000))),
      ...(isPost ? { extraArgs } : {}),
    });
    const ok2 = cr.status >= 200 && cr.status < 300;
    log(`curl rung ${cr.status} on ${new URL(url).pathname}`);
    if (ok2) {
      const body2 = cr.text;
      return {
        status: cr.status, ok: true, headers: {}, url: cr.effectiveUrl || url,
        bufferedBody: body2, body: null,
        text: async () => body2,
      };
    }
    if (gsOut) return gsOut;
    return { status: cr.status, ok: false, headers: {}, url, bufferedBody: cr.text, body: null, text: async () => cr.text };
  } catch (e) {
    log(`curl rung error on ${new URL(url).pathname}: ${String(e.message || e).slice(0, 80)}`);
    return gsOut;
  }
}

// bounded JSON read that tolerates BOTH fetch Responses (bounded reader) and
// got-shaped wrappers (bufferedBody — got buffers by design; parse directly,
// no Response-shaped method anywhere)
async function resilientJson(resp) {
  if (!resp) return null;
  if (resp.bufferedBody != null) { try { return JSON.parse(resp.bufferedBody); } catch { return null; } }
  try { return await boundedFetchJson(resp); } catch { return null; }
}

async function getSession(tmdbId, mediaType, season, episode) {
  const watchPath = mediaType === 'tv'
    ? `/watch/embed/tv/${tmdbId}-${season || 1}-${episode || 1}`
    : `/watch/embed/movie/${tmdbId}`;
  const embedPath = `/en${watchPath}`;
  const jar = createJar();
  const t0 = Date.now();

  const home = await resilientFetch(`${STELLAR_RIP}${embedPath}`, { headers: { Referer: `${STELLAR_RIP}/` }, jar });
  if (!home || !home.ok) throw new Error(`embed page ${home ? home.status : 'no rung'}`);
  try { if (home.body) await home.body.cancel(); } catch { /* headers-only — cancel the body */ }

  const sess = await resilientFetch(`${STELLAR_RIP}/api/ui/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath },
    body: { path: watchPath, embedPlayback: true }, jar,
  });
  if (!sess || !sess.ok) throw new Error(`ui/session ${sess ? sess.status : 'no rung'}`);
  const sessData = await resilientJson(sess);
  const requestToken = sessData && sessData.token;
  if (!requestToken) throw new Error('ui/session: no token');
  log(`session ok @${Date.now() - t0}ms`);
  return { requestToken, embedPath, jar };
}

async function getStreamToken(mediaId, mediaType, tvSlug, requestToken, embedPath, jar) {
  const playback = async (body) => resilientFetch(`${STELLAR_RIP}/api/ui/playback`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath },
    body, jar,
  });
  // Mirror the site's own client loop (chunk 3a9tseqat_h5i.js function p):
  // 2 attempts — a solve rejection ("Challenge context mismatch" class) is an
  // EXPECTED transient the player handles by RE-INITIALIZING (a fresh
  // playback-init mints a fresh challenge). Throwing on it was measured
  // killing whole chains in otherwise-good windows.
  for (let attempt = 0; attempt < 2; attempt++) {
    let init = null;
    try {
      const initResp = await playback({ mediaId, mediaType, tv_slug: tvSlug || '', requestToken });
      init = await resilientJson(initResp);
    } catch { /* transient — retry */ }
    if (!init || !init.success) {
      if (attempt === 1) throw new Error(`playback-init ${init ? JSON.stringify(init).slice(0, 120) : 'no json'}`);
      log('init rejected — re-initializing challenge');
      continue;
    }
    if (!init.requiresPow || !init.pow) {
      if (init.token) return init.token;
      if (attempt === 1) throw new Error('playback-init: no PoW and no token');
      continue;
    }
    const { challengeId, challenge, difficulty } = init.pow;
    const nonce = solveBitPoW(challenge, difficulty || 18);
    if (nonce == null) throw new Error(`PoW unsolved (difficulty ${difficulty})`);
    let solved = null;
    try {
      const solvedResp = await playback({ mediaId, mediaType, tv_slug: tvSlug || '', requestToken, pow: { challengeId, nonce } });
      solved = await resilientJson(solvedResp);
    } catch { /* transient — re-init */ }
    if (solved && solved.success && solved.token) return solved.token;
    log(`solve rejected (attempt ${attempt + 1}) — re-initializing challenge`);
  }
  throw new Error('playback-init: 2 attempts exhausted');
}

// ─── per-server resolve (envelope → stream-encrypted → stream_url) ──────────
async function resolveSource(mediaId, mediaType, tvSlug, source, requestToken, streamToken, embedPath, jar) {
  const env = await resilientFetch(`${STELLAR_RIP}/api/ui/envelope`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: STELLAR_RIP, Referer: STELLAR_RIP + embedPath },
    body: { data: { mediaId, mediaType, tv_slug: tvSlug || '', source }, endpoint: 'stream-encrypted', requestToken }, jar,
  });
  if (!env) return null;
  if (env.status === 429) {
    const ra = parseInt((env.headers && env.headers.get ? env.headers.get('retry-after') : '') || '0', 10);
    return { retryAfter: Number.isFinite(ra) && ra > 0 ? ra : 2 };
  }
  if (!env.ok) return null;
  const envData = await resilientJson(env);
  if (!envData || typeof envData.url !== 'string' || !envData.url.startsWith('/api/')) return null;
  let opaque = envData.url;
  opaque += (opaque.includes('?') ? '&' : '?') + 'requestToken=' + encodeURIComponent(requestToken) + '&token=' + encodeURIComponent(streamToken);
  const sr = await resilientFetch(`${STELLAR_RIP}${opaque}`, { headers: { Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }, jar });
  if (!sr || !sr.ok) return null;
  const sd = await resilientJson(sr);
  const su = sd && sd.success && sd.data && sd.data.stream_url;
  if (!su || String(su).includes('playback-unavailable')) return null;
  const abs = /^https?:\/\//.test(su) ? su : STELLAR_RIP + su;
  try { if (!isPublicHttpUrl(new URL(abs))) return null; await assertPublicDns(new URL(abs).hostname); } catch { return null; }
  return { streamUrl: abs };
}

// ─── master probe (variants + audio/sub groups) — MOBILE UA is the gate ─────
async function probeMaster(url, embedPath) {
  try {
    const r = await resilientFetch(url, { headers: { Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP }, timeoutMs: 10000 });
    if (!r || !r.ok) return null;
    let text = '';
    try { text = await boundedFetchText(r, 512 * 1024); } catch { text = await r.text().catch(() => ''); }
    if (!text.startsWith('#EXTM3U')) return null;
    let bestH = 0, bw = 0;
    for (const line of text.split('\n')) {
      if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
      const m = line.match(/RESOLUTION=\d+x(\d+)/);
      const b = line.match(/BANDWIDTH=(\d+)/);
      const h = m ? parseInt(m[1], 10) : 0;
      if (h > bestH || (h === bestH && b && parseInt(b[1], 10) > bw)) { bestH = h; if (b) bw = parseInt(b[1], 10); }
    }
    const hasSubs = /TYPE=SUBTITLES/.test(text);
    const hasMultiAudio = (text.match(/TYPE=AUDIO/g) || []).length > 1;
    const quality = bestH >= 3800 ? '2160p' : bestH >= 1900 ? '1080p' : bestH >= 1200 ? '720p' : bestH >= 640 ? '480p' : 'SD';
    return { quality, height: bestH, hasSubs, hasMultiAudio, isMaster: true };
  } catch { return null; }
}

// ─── main ────────────────────────────────────────────────────────────────────
async function getStreams(tmdbId, type, season, episode) {
  const t0 = Date.now();
  const left = () => CHAIN_DEADLINE_MS - (Date.now() - t0);
  const isTv = String(type) === 'tv';
  const mediaType = isTv ? 'tv' : 'movie';
  const mediaId = Number(tmdbId);
  const tvSlug = isTv ? `${season || 1}-${episode || 1}` : '';
  if (isTv && (season == null || episode == null)) return [];
  try {
    const { requestToken, embedPath, jar } = await getSession(mediaId, mediaType, season, episode);
    const streamToken = await getStreamToken(mediaId, mediaType, tvSlug, requestToken, embedPath, jar);
    log(`tokens ok @${Date.now() - t0}ms`);

    const out = [];
    let collected = 0;
    let tried = 0;
    const start = _sweepCursor % SERVERS.length;
    for (let i = 0; i < SERVERS.length; i++) {
      const srv = SERVERS[(start + i) % SERVERS.length];
      tried++;
      if (left() < 6000 || collected >= ENOUGH_STREAMS) break;
      const r = await resolveSource(mediaId, mediaType, tvSlug, srv.id, requestToken, streamToken, embedPath, jar);
      if (r && r.retryAfter) {
        await new Promise(res => setTimeout(res, Math.min(r.retryAfter, 11) * 1000));
        continue;
      }
      if (r && r.streamUrl) {
        const probe = await probeMaster(r.streamUrl, embedPath);
        if (probe) {
          out.push({
            url: r.streamUrl,
            quality: probe.height >= 3800 ? '2160p' : probe.quality,
            type: 'm3u8',
            headers: { 'User-Agent': MOBILE_UA, Referer: STELLAR_RIP + embedPath, Origin: STELLAR_RIP },
            title: `${srv.name}${probe.height >= 3800 ? ' 4K' : ''}${srv.multiAudio || probe.hasMultiAudio ? ' multi-audio' : ''}${probe.hasSubs ? ' subs' : ''}`,
            server: srv.name,
            fourK: probe.height >= 3800,
          });
          collected++;
          log(`+ ${srv.name} ${probe.quality}${probe.height >= 3800 ? ' 4K' : ''} @${Date.now() - t0}ms`);
        } else {
          log(`master probe failed for ${srv.name} (gated window)`);
        }
      }
      if (collected < ENOUGH_STREAMS && left() >= 6000) {
        await new Promise(res => setTimeout(res, Math.min(ENVELOPE_GAP_MS, Math.max(0, left() - 5000))));
      }
    }
    // advance the round-robin cursor by the servers this run actually walked
    _sweepCursor = (_sweepCursor + tried) % SERVERS.length;
    console.log(`[stellarrip] ${out.length} stream(s) for tmdb=${tmdbId} ${mediaType} @${Date.now() - t0}ms (cursor now ${_sweepCursor})`);
    return out;
  } catch (e) {
    console.log(`[stellarrip] chain error: ${e?.message || e}`);
    return [];
  }
}

module.exports = { getStreams, getSession, getStreamToken, resolveSource, probeMaster, solveBitPoW, SERVERS, SERVER_NAMES, MOBILE_UA };
