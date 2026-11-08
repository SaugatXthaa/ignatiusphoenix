// src/source/IMDBPlay.js
// imdbplay.tech — movies/TV/anime via vidsrc.me backend (up to 4K)
//
// REVERSE-ENGINEERED CHAIN (fully resolved to direct playable m3u8):
//   1. TMDB → IMDB ID
//   2. proxy.garageband.rocks/vs_src.php?type={type}&id={imdbId} → {src: embed URL}
//   3. cloudorchestranova.com embed page → window.CFG with playerUrl + metaApi
//   4. data.vidsrcme.ru/api.php?type={type}&imdb={imdbId}&stream_urls → encrypted stream URLs + WASM URL
//   5. Download WASM → compile → decrypt stream_urls (ChaCha20 via WebAssembly)
//   6. peregrinepalaver.space/generate.php → JWT token (IP-bound)
//   7. Append ?token={jwt} to m3u8 URL → DIRECT PLAYABLE HLS STREAM
//
// The m3u8 URL + token is returned as a direct stream (routed through /proxy for HLS rewriting)
// Stremio plays it directly via HLS.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs'; // central site-secret registry (env-overridable)
import { createRequire } from 'module'; // Task 321: egress-guard access for the wasm fetch gate

// Task 338 (security audit run-11, confirmed-medium vidsrc transport rungs
// zero egress policy): the got/plain rungs below ride the shared guardedProbe
// policy chain. got-scraping CANNOT take the undici dispatcher (Task-335
// no-playback-transport doctrine) AND the Task-210 chain REQUIRES its JA3
// fingerprint — so gotGet walks redirects MANUALLY with assertPublicProbeHop
// (name + resolve-and-refuse DNS) before every hop: the exact run-10
// movieshunt_v2/manual-walk parity shape. Worker-isolated wasm: vidsrcWasm.cjs.
const gpReq = createRequire(import.meta.url);
const { assertPublicProbeHop, guardedProbeFetch, boundedProbeText, boundedProbeBytes } = gpReq('../utils/guardedProbe.cjs');

const BASE_URL = 'https://www.imdbplay.tech';
const GARAGEBAND_API = 'https://proxy.garageband.rocks/vs_src.php';
const VS_API = 'https://data.vidsrcme.ru/api.php';
const TMDB_API_KEY = TMDB_PRIMARY;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let _gotScraping = null;
async function getGot() {
  if (_gotScraping) return _gotScraping;
  try { const mod = await import('got-scraping'); _gotScraping = mod.gotScraping; }
  catch (e) { console.error('[imdbplay] Failed to load got-scraping:', e.message); }
  return _gotScraping;
}

async function gotGet(url, headers = {}, timeoutMs = 12000, responseType) {
  const got = await getGot();
  if (!got) throw new Error('got-scraping unavailable');
  const opts = {
    headers: { 'User-Agent': UA, ...headers },
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    // Task 338 (run-11 ⑧): MANUAL redirect walk — followRedirect:true let
    // got hop to attacker-shaped targets with zero policy (run-11 fixture:
    // 302→private fetched+scanned). Every hop is checked before it dials.
    followRedirect: false,
    http2: true,
  };
  if (responseType === 'buffer') opts.responseType = 'buffer';
  // Task 51: one fast retry on the h2 GOAWAY class (upstream closes h2
  // sessions under load — "New streams cannot be created after receiving a
  // GOAWAY"); the retry rides the same timeout budget via got's own request
  // timeout, only the GOAWAY/HTTP2 class is retried.
  const attempt = (u) => got(u, opts).catch(async (e) => {
    const msg = e?.message || String(e);
    if (!/GOAWAY|HTTP\/2/i.test(msg)) throw e;
    await new Promise(r => setTimeout(r, 400));
    opts.http2 = false; // h1 second attempt — immune to the h2 session class
    return got(u, opts);
  });
  let current = String(url);
  for (let hop = 0; hop < 10; hop++) {
    try {
      const parsed = await assertPublicProbeHop(current); // name policy + resolve-and-refuse DNS — throws EGRESS_PRIVATE
      current = parsed.href;
    } catch (e) {
      const err = new Error(`EGRESS_PRIVATE: gotGet hop refused (${String(e?.message || e).slice(0, 80)})`);
      err.code = 'EGRESS_PRIVATE';
      throw err;
    }
    const res = await attempt(current);
    const loc = res?.headers?.location || res?.headers?.Location;
    if (res.statusCode >= 300 && res.statusCode < 400 && loc) {
      try { current = new URL(String(loc), current).href; continue; }
      catch { throw new Error('gotGet: unparseable redirect Location'); }
    }
    return res;
  }
  const err = new Error('EGRESS_PRIVATE: gotGet redirect budget exhausted');
  err.code = 'EGRESS_PRIVATE';
  throw err;
}

async function gotJson(url, headers = {}, timeoutMs = 12000) {
  const res = await gotGet(url, { Accept: 'application/json', ...headers }, timeoutMs);
  if (res.statusCode !== 200) return null;
  try { return JSON.parse(res.body); } catch { return null; }
}

async function isAnimeContent(fetcher, ctx, tmdbId) {
  try {
    const type = tmdbId.season ? 'tv' : 'movie';
    const url = new URL(`https://api.themoviedb.org/3/${type}/${tmdbId.id}`);
    url.searchParams.set('api_key', TMDB_API_KEY);
    const data = await fetcher.json(ctx, url);
    if (!data) return false;
    if ((data.genres || []).some(g => g.id === 16)) return true;
    if (data.original_language === 'ja') return true;
    return false;
  } catch { return false; }
}

function parseHeight(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('2160') || t.includes('4k')) return 2160;
  if (t.includes('1080')) return 1080;
  if (t.includes('720')) return 720;
  if (t.includes('480')) return 480;
  return 1080;
}

function parseCodec(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('x265') || t.includes('h265') || t.includes('hevc') || t.includes('h.265')) return 'HEVC';
  if (t.includes('x264') || t.includes('h264') || t.includes('h.264') || t.includes('avc')) return 'x264';
  if (t.includes('2160') || t.includes('4k')) return 'HEVC';
  return 'x264';
}

function parseSourceType(text) {
  const t = (text || '').toLowerCase();
  if (t.includes('remux')) return 'BluRay Remux';
  if (t.includes('bluray') || t.includes('brrip') || t.includes('bdrip')) return 'BluRay';
  if (t.includes('web-dl') || t.includes('webdl') || t.includes('web dl')) return 'WebDL';
  if (t.includes('webrip')) return 'WebRip';
  if (t.includes('hdrip')) return 'HDRip';
  return 'WebDL';
}

function parseLanguage(text, isAnime) {
  const t = (text || '').toLowerCase();
  if (isAnime) {
    if (t.includes('dual') || (t.includes('japanese') && (t.includes('hindi') || t.includes('english')))) return 'Dual Audio (Sub+Dub)';
    if (t.includes('japanese')) return 'Japanese (Sub)';
    return 'Japanese';
  }
  if (t.includes('dual') || (t.includes('hindi') && t.includes('english'))) return 'Dual Audio';
  if (t.includes('hindi')) return 'Hindi';
  if (t.includes('english')) return 'English';
  return 'English';
}

// Decrypt stream_urls using the vidsrc.me WASM module
async function decryptStreamUrls(encryptedB64, wasmUrl) {
  try {
    // Task 321 (security audit run-1, scraper-layer.remote-wasm-exec-unpinned):
    // wasm_url is upstream-JSON — egress doctrine (https + public + DNS) and a
    // 5MB/magic-byte ceiling now gate it before the compile.
    try {
      const guard = gpReq('../utils/egress-guard.cjs');
      const wu = new URL(String(wasmUrl || ''));
      if (wu.protocol !== 'https:' || !guard.isPublicHttpUrl(wu)) return [];
      await guard.assertPublicDns(wu.hostname);
    } catch { return []; }
    // Task 338 (run-11 ⑧+⑦): the wasm fetch rides guardedProbeFetch
    // (connect-time dispatcher parity) with a bounded BYTES read — the old
    // got buffer path read the ENTIRE body before the 5MB check.
    const wasmRes = await guardedProbeFetch(String(wasmUrl), { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(10000) });
    if (wasmRes.status !== 200) return [];
    const wasmBytes = await boundedProbeBytes(wasmRes, 5 * 1024 * 1024);
    if (!wasmBytes || !wasmBytes.length) return [];
    if (!(wasmBytes[0] === 0x00 && wasmBytes[1] === 0x61 && wasmBytes[2] === 0x73 && wasmBytes[3] === 0x6d)) return [];

    // Task 338 (run-11 ⑦): compile + decrypt moved OUT of the server event
    // loop into a hard-terminable worker (run-11 fixture: a 45-byte import-
    // free module blocks an in-process compile PERMANENTLY). Pin bar arms
    // when src/vendor/vidsrc/wasm.sha384 is vendored (vidsrcWasm.cjs header).
    // Task 339 (vendoring): integrity observability — the debug trace records
    // WHICH module bytes ran (sha384), their size, the upstream URL and the
    // pin state; the committed vendor pin is captured from this line on prod.
    const { decryptStreamUrlsInWorker, sha384Hex, wasmPinStatus } = gpReq('../utils/vidsrcWasm.cjs');
    const enc = Buffer.from(encryptedB64, 'base64');
    console.log(`[imdbplay] wasm sha384=${sha384Hex(wasmBytes)} bytes=${wasmBytes.length} url=${String(wasmUrl).slice(0, 120)} pin=${wasmPinStatus().armed ? 'ARMED' : 'off'}`);
    return await decryptStreamUrlsInWorker(wasmBytes, enc);
  } catch (e) {
    console.log(`[imdbplay] WASM decrypt error: ${e.message}`);
    return [];
  }
}

// Task 147 — per-host token cache + transport unification (both measured
// live on the sandbox egress):
// ① The JWT from generate.php is IP-BOUND (payload carries ip_cidr of the
//   MINT request). fetchToken used got while the ship-time validation used
//   plain fetch — on multi-IP egresses (NAT pools) the two transports take
//   DIFFERENT source IPs → every validation answers 403 "ip <ip> not in
//   range" even though the same URL+token validates 200 from ONE transport.
//   Fix: mint via plain fetch (the SAME transport as validation).
// ② generate.php rate-limits: 3 serial mints for the same host (every
//   Inception stream URL lives on the same peregrinepalaver.space fleet
//   member) → 429 on the 2nd/3rd. Fix: ONE token per host per resolve,
//   reused across all URLs of that host (the JWT is host-scoped, not
//   URL-scoped — measured).
const _tokenCache = new Map(); // host → { token, ts }
const TOKEN_TTL_MS = 4 * 60 * 1000; // JWT exp measured ~4h; conservative 4min
async function fetchToken(streamHost) {
  const hit = _tokenCache.get(streamHost);
  if (hit && Date.now() - hit.ts < TOKEN_TTL_MS) return hit.token;
  try {
    // Task 338 (run-11 ⑧): streamHost comes from WASM-DECRYPTED plaintext —
    // this rung previously dialed with zero policy. guardedProbeFetch: entry
    // + DNS + per-hop connect dispatcher + final-hop; a private/attacker
    // origin refuses here (EGRESS_PRIVATE → catch → null → per-URL drop).
    const tokenUrl = `https://${streamHost}/generate.php`;
    const res = await guardedProbeFetch(tokenUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Referer: 'https://cloudorchestranova.com/' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const body = await boundedProbeText(res, 64 * 1024);
      if (body && !body.includes('<')) {
        const token = body.trim();
        _tokenCache.set(streamHost, { token, ts: Date.now() });
        return token;
      }
    } else {
      await res.body?.cancel().catch(() => {});
      console.log(`[imdbplay] token fetch HTTP ${res.status} for ${streamHost}`);
    }
  } catch (e) {
    console.log(`[imdbplay] Token fetch error: ${e.message}`);
  }
  return null;
}

export class IMDBPlay extends Source {
  constructor(fetcher) {
    super();
    this.id = 'imdbplay';
    this.label = 'IMDBPlay';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    this.baseUrl = BASE_URL;
    this.fetcher = fetcher;
    this.ttl = 5 * 60 * 1000; // 5min — tokens are short-lived
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const isAnime = await isAnimeContent(this.fetcher, ctx, tmdbId);

    // Resolve IMDB ID from TMDB
    let imdbId = null;
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const tmdbUrl = new URL(`https://api.themoviedb.org/3/${type}/${tmdbId.id}`);
      tmdbUrl.searchParams.set('api_key', TMDB_API_KEY);
      tmdbUrl.searchParams.set('append_to_response', 'external_ids');
      const tmdbData = await gotJson(tmdbUrl.href);
      imdbId = tmdbData?.imdb_id || tmdbData?.external_ids?.imdb_id;
    } catch (e) {
      console.log(`[imdbplay] Failed to get IMDB ID: ${e.message}`);
    }

    if (!imdbId || !imdbId.startsWith('tt')) {
      console.log('[imdbplay] No IMDB ID found');
      return [];
    }
    console.log(`[imdbplay] IMDB: ${imdbId}${isAnime ? ' [ANIME]' : ''}`);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const season = tmdbId.season || null;
    const episode = tmdbId.episode || null;

    // Step 1: Fetch vs_src.php to get embed URL
    let vsApiUrl = `${GARAGEBAND_API}?type=${mediaType}&id=${imdbId}`;
    if (mediaType === 'tv' && season && episode) {
      vsApiUrl += `&season=${season}&episode=${episode}`;
    }
    const vsData = await gotJson(vsApiUrl, { Referer: 'https://proxy.garageband.rocks/' });
    if (!vsData?.src) {
      console.log('[imdbplay] No embed URL from vs_src.php');
      return [];
    }
    const embedUrl = vsData.src;
    const embedOrigin = new URL(embedUrl).origin;
    console.log(`[imdbplay] Embed: ${embedUrl.slice(0, 60)}...`);

    // Step 2: Fetch embed page to get window.CFG (Task 210 RE: the API host
    // ROTATED from the hardcoded data.vidsrcme.ru to data.vidsrc.sh AND now
    // requires a single-use IP-bound `api_token` JWT that is minted at the
    // PLAYER-page render and embedded in its window.CONFIG alongside the live
    // api URL — the old static hosts answer 403 "invalid api token" to every
    // tokenless call. The player page also JA3-gates plain fetch, so the
    // whole chain rides got-scraping.)
    const embedRes = await gotGet(embedUrl, { Referer: 'https://proxy.garageband.rocks/' });
    if (embedRes.statusCode !== 200) {
      console.log('[imdbplay] Embed page failed');
      return [];
    }
    const embedHtml = typeof embedRes.body === 'string' ? embedRes.body : '';
    const cfgMatch = embedHtml.match(/window\.CFG\s*=\s*(\{[\s\S]*?\});/);
    if (cfgMatch) {
      let cfg = null;
      try { cfg = JSON.parse(cfgMatch[1].replace(/\\u0026/g, '&')); } catch { }
      if (cfg?.playerUrl) {
        try {
          const playerUrl = new URL(cfg.playerUrl, embedUrl).href;
          const playerRes = await gotGet(playerUrl, { Referer: embedUrl, Accept: 'text/html,application/xhtml+xml,*/*' }, 15000);
          const playerHtml = typeof playerRes.body === 'string' ? playerRes.body : '';
          const apiMatch = playerHtml.match(/"api":"([^"]+)"/);
          const tokMatch = playerHtml.match(/"apiToken":"([^"]+)"/);
          // Task 257: the player page's window.CONFIG no longer carries an
          // "api" field — the live API is now CONFIG.metaApi / CONFIG.streamBase
          // (both data.vidsrc.sh; measured 2026-10-13) and the flow is still
          // `metaApi + api_token=<single-use IP-bound JWT>` (player.js
          // withApiToken + vsFetchJSON measured; parity-flip contract below
          // unchanged — token.ip must equal the API call's egress IP, 200
          // verified when they match).
          let cfg2 = null;
          if (!apiMatch) {
            const cfg2Match = playerHtml.match(/window\.CONFIG\s*=\s*(\{[\s\S]*?\});/);
            try { cfg2 = cfg2Match ? JSON.parse(cfg2Match[1].replace(/\\u0026/g, '&')) : null; } catch { }
          }
          const liveApiDerived = apiMatch
            ? apiMatch[1].replace(/\\u0026/g, '&')
            : cfg2?.metaApi || (cfg2?.streamBase
                ? cfg2.streamBase + (mediaType === 'tv' && season && episode ? `&season=${season}&episode=${episode}` : '')
                : null);
          if (liveApiDerived) {
            // ensure season/episode params on tv (the site's own CONFIG carries
            // them; belt-and-braces if a future upstream drops them)
            let liveApiUrl = liveApiDerived;
            if (mediaType === 'tv' && season && episode && !/season=/.test(liveApiUrl)) {
              liveApiUrl += `&season=${season}&episode=${episode}`;
            }
            if (!/stream_urls/.test(liveApiUrl)) liveApiUrl += '&stream_urls';

            if (!tokMatch) {
              console.log('[imdbplay] no apiToken in player page — trying tokenless');
              var apiData = await gotJson(liveApiUrl, { Referer: playerUrl });
            } else {
              // Task 210: the JWT embeds the IP of the connection that rendered
              // the player page ({"exp":…,"ip":…,"n":…} measured). Our egress is
              // a NAT pool that ALTERNATES two IPs per connection (measured
              // 47.57.242.119 ↔ 47.57.232.232 strict round-robin) — so the API
              // call lands on the wrong IP ~50% of the time and answers 403
              // "invalid api token" (the token is SINGLE-USE: any 403 burns it).
              // Contract: random parity-flip dummy connection before each API
              // call (de-syncs deterministic alternation under sequential test
              // conditions; harmless when draws are already random under
              // concurrency) + re-mint on 403 (Task 147 ip_cidr retry pattern).
              // 4 attempts ≈ 94% even worst-case.
              let token = tokMatch[1];
              let apiDataRes = null;
              for (let attempt = 1; attempt <= 4; attempt++) {
                // UNCONDITIONAL parity dummy: our egress round-robins two IPs
                // per connection (measured strict alternation). mint at conn k
                // → dummy at k+1 → API at k+2 puts mint and API on the SAME
                // parity → same IP → the IP-bound JWT validates. Skipping the
                // dummy put the API call on the opposite parity every time
                // (measured 403 loop). Harmless when the pool is random.
                try { await gotGet(new URL(liveApiUrl).origin + '/', { Accept: 'text/html' }, 5000); } catch { }
                apiDataRes = await gotJson(liveApiUrl + '&api_token=' + encodeURIComponent(token), { Referer: playerUrl });
                if (apiDataRes?.data) break;
                if (attempt === 4) { console.log('[imdbplay] API failed (api_token retries exhausted)'); apiDataRes = null; break; }
                const refresh = await gotGet(playerUrl, { Referer: embedUrl, Accept: 'text/html,application/xhtml+xml,*/*' }, 15000);
                const refreshHtml = typeof refresh.body === 'string' ? refresh.body : '';
                const fresh = refreshHtml.match(/"apiToken":"([^"]+)"/);
                if (!fresh) { console.log('[imdbplay] token refresh failed'); apiDataRes = null; break; }
                token = fresh[1];
              }
              var apiData = apiDataRes;
            }
          } else {
            console.log('[imdbplay] no api url in player page — falling back to legacy API');
            var apiData = await gotJson(`${VS_API}?type=${mediaType}&imdb=${imdbId}&stream_urls${mediaType === 'tv' && season && episode ? `&season=${season}&episode=${episode}` : ''}`, { Referer: embedOrigin + '/' });
          }
        } catch (e) {
          console.log(`[imdbplay] player-page chain error: ${e.message} — falling back to legacy API`);
          var apiData = await gotJson(`${VS_API}?type=${mediaType}&imdb=${imdbId}&stream_urls${mediaType === 'tv' && season && episode ? `&season=${season}&episode=${episode}` : ''}`, { Referer: embedOrigin + '/' });
        }
      } else {
        // CFG without playerUrl (older layout) — legacy path
        var apiData = await gotJson(`${VS_API}?type=${mediaType}&imdb=${imdbId}&stream_urls${mediaType === 'tv' && season && episode ? `&season=${season}&episode=${episode}` : ''}`, { Referer: embedOrigin + '/' });
      }
    } else {
      // No CFG at all — legacy static path (pre-rotation layout)
      var apiData = await gotJson(`${VS_API}?type=${mediaType}&imdb=${imdbId}&stream_urls${mediaType === 'tv' && season && episode ? `&season=${season}&episode=${episode}` : ''}`, { Referer: embedOrigin + '/' });
    }
    if (!apiData?.data) {
      console.log('[imdbplay] API failed');
      return [];
    }

    const fileName = apiData.data.file_name || '';
    const height = parseHeight(fileName);
    const codec = parseCodec(fileName);
    const sourceType = parseSourceType(fileName);
    const language = parseLanguage(fileName, isAnime);
    console.log(`[imdbplay] File: ${fileName.slice(0, 50)}... | ${height}p ${codec}`);

    // Step 4: Decrypt stream URLs using WASM
    if (!apiData.data.stream_urls || typeof apiData.data.stream_urls !== 'string') {
      console.log('[imdbplay] No encrypted stream_urls');
      return [];
    }
    if (!apiData.vs?.wasm_url) {
      console.log('[imdbplay] No WASM URL');
      return [];
    }

    const streamUrls = await decryptStreamUrls(apiData.data.stream_urls, apiData.vs.wasm_url);
    if (streamUrls.length === 0) {
      console.log('[imdbplay] Decryption returned no URLs');
      return [];
    }
    console.log(`[imdbplay] Decrypted: ${streamUrls.length} stream URL(s)`);

    // Step 5: Fetch token from the stream host's generate.php
    const results = [];
    for (const streamUrl of streamUrls) {
      try {
        const streamHost = new URL(streamUrl).hostname;
        const token = await fetchToken(streamHost);
        if (!token) {
          console.log(`[imdbplay] No token for ${streamHost}`);
          continue;
        }

        // Append token to stream URL
        const urlWithToken = streamUrl + (streamUrl.includes('?') ? '&' : '?') + 'token=' + token;
        const streamUrlObj = new URL(urlWithToken);

        // Task 143 — fail-honest ship-time validation. Production evidence:
        // the imdbplay per-title worker fleet is heterogeneous — peregrine-
        // palaver.space / bric-a-brac-bulwark.site answer 200 #EXTM3U while
        // rhapsodyinrust.site answered 403 (9-byte "Forbidden") at play time
        // on the same round. Token presence is NOT liveness. The probe mirrors
        // the DEVICE (plain fetch + curl UA); the master must answer <400
        // right now or the card does not ship.
        // Task 338 (run-11 ⑧): the ship-probe is a transport rung too —
        // guardedProbeFetch (streamUrl is wasm-decrypted plaintext + token).
        try {
          const probe = await guardedProbeFetch(streamUrlObj.href, {
            headers: { 'User-Agent': 'curl/8.7.1', Accept: '*/*', Referer: embedOrigin + '/' },
            redirect: 'follow',
            signal: AbortSignal.timeout(10000),
          });
          if (probe.status >= 400) {
            console.log(`[imdbplay] ship-time validation failed ${probe.status} for ${streamHost} — dropping`);
            await probe.body?.cancel().catch(() => {});
            continue;
          }
          await probe.body?.cancel().catch(() => {});
        } catch (e) {
          console.log(`[imdbplay] ship-time validation error for ${streamHost}: ${e.message} — dropping`);
          continue;
        }

        // Route through /proxy for HLS rewriting (m3u8 needs Referer)
        const proxyUrl = new URL('/proxy', ctx.hostUrl);
        proxyUrl.searchParams.set('url', streamUrlObj.href);
        proxyUrl.searchParams.set('referer', embedOrigin + '/');

        const countryCodes = isAnime
          ? [CountryCode.multi, CountryCode.ja, CountryCode.en]
          : [CountryCode.multi, CountryCode.hi, CountryCode.en];
        const audioTag = isAnime ? ' [SUB+DUB]' : '';

        results.push({
          url: proxyUrl,
          format: Format.hls,
          meta: {
            countryCodes,
            // Task 498: profile face — §10 replaces extras with the real tokens (the
            // measured per-title `language` field rides in the title text)
            staticAudioFace: true,
            title: `${title} — [IMDBPlay ${height}p ${sourceType} ${codec} ${language}]${audioTag}`,
            sourceId: this.id,
            sourceLabel: this.label,
            height,
            sourceType,
            codec,
            serverName: streamHost,
            audioLabel: language,
            isMultiAudio: /multi|dual/i.test(language),
            ...(isAnime && { isMultiAudio: true }),
            // Task 285c: the api.php payload's raw release filename (same
            // family as playimdb's streamdata.vaplayer.ru — measured 403
            // tokenless but the live token chain HAS apiData in hand). The
            // four derived fields above only cover height/codec/source/lang;
            // releaseName feeds enrichMeta's full grammar (audio channels,
            // groups, tags) — parse-only, never displayed raw.
            ...(fileName && { releaseName: fileName }),
            // Same api.php family ships default_subs (playimdb measured);
            // fill-if-missing — only when the stream carries none itself.
            ...(Array.isArray(apiData.default_subs) && apiData.default_subs.length > 0 && {
              subtitles: apiData.default_subs
                .filter((d) => d && (d.url || d.file_url))
                .map((d) => ({
                  id: String(d.code || d.lang || 'en').slice(0, 8),
                  url: d.url || d.file_url,
                  lang: String(d.lang || d.code || 'en'),
                })),
            }),
          },
        });

        console.log(`[imdbplay] ✓ ${streamHost} (token: ${token.slice(0, 20)}...)`);
        // Don't break — return ALL streams (different hosts = different servers)
      } catch (e) {
        console.log(`[imdbplay] Stream failed: ${e.message}`);
      }
    }

    console.log(`[imdbplay] ${results.length} direct playable stream(s)${isAnime ? ' [anime]' : ''}`);
    return results;
  }
}
