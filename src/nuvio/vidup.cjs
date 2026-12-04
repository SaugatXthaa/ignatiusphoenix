// src/nuvio/vidup.cjs
// vidup.to — TMDB-based movie/TV (anime included via TMDB ids) streaming.
//
// Task 659 (owner: EncDecEndpoints toolkit — https://github.com/smy778/EncDecEndpoints):
// the vidup lane derived from the toolkit's samples/vidup.py protocol, then
// MEASURED end to end from the sandbox on 2026-12-05:
//   page GET (CF TLS → got-scraping) → `\\"en\\":\\"…\\"` token →
//   enc-dec.app/api/enc-vidup?text=<token>&stage=1 → {stage1,token} →
//   POST stage1 (X-CSRF-Token + Cookie jar + Referer vidup.to) →
//   enc-dec.app/api/enc-vidup?text=<resp>&stage=2 → {servers,stream,token} →
//   POST servers → dec-vidup → [{name,description,data}] →
//   per server: POST {stream}/{data} → dec-vidup → {url, tracks, noReferrer, …}.
// Measured: GOT S1E1 servers Euro/Zenith ("Original audio, 4K") +
// Viper (dead lane — master 404, dropped); master ladder 2160p/1080p/720p/480p
// on moon.goldenkite.top; goldenkite REQUIRES Referer https://vidup.to/
// (measured 403 openresty without it, 200 #EXTM3U with it via browser-TLS
// got-scraping); subtitle tracks ship in the payload (Inception English vtt
// fetched 200); anime works via TMDB ids (JUJUTSU KAISEN delivered; Frieren
// honest-empty — title not on vidup). vidfast/vidcore/nexa lanes measured
// DEAD (their stage routes moved; dec endpoints offline per enc-dec status)
// — only vidup was implemented.
//
// The enc-dec.app backbone is the SAME service the shipped VidLink lane
// rides (proven from Render egress — 200 via /debug/rawfetch, Task-625 storm
// hardening already in vidlink.cjs).

const API = 'https://enc-dec.app/api';
const BASE = 'https://vidup.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36';
const REFERER = BASE + '/';
const ORIGIN = BASE;

const { assertPublicProbeHop, assertPublicProbeUrl } = require('../utils/guardedProbe.cjs');

// ─── got-scraping dynamic import (the vegamovies.cjs pattern) ───
var _gotScrapingMod = null;
function getGotScraping() {
  if (_gotScrapingMod !== null) return Promise.resolve(_gotScrapingMod);
  return import('got-scraping').then(function (mod) {
    _gotScrapingMod = mod.gotScraping || (mod.default && mod.default.gotScraping) || mod.default;
    return _gotScrapingMod;
  }).catch(function () {
    _gotScrapingMod = false;
    return false;
  });
}

function cookieFromGot(res) {
  const sc = res.headers['set-cookie'];
  if (!sc) return '';
  const list = Array.isArray(sc) ? sc : [sc];
  return list.map(function (c) { return String(c).split(';')[0]; }).join('; ');
}

async function gotFetch(url, opts) {
  opts = opts || {};
  const gs = await getGotScraping();
  if (!gs) throw new Error('got-scraping unavailable');
  await assertPublicProbeHop(url); // Task-337 law: got rungs pre-guard name+DNS per hop
  const res = await gs({
    url: url,
    method: opts.method || 'GET',
    headers: Object.assign({
      'User-Agent': UA,
      'Accept': opts.accept || '*/*',
      ...(opts.method && opts.method !== 'GET' ? {} : { 'Accept-Language': 'en-US,en;q=0.9' }),
    }, opts.headers || {}),
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    timeout: { request: opts.timeoutMs || 20000 },
    throwHttpErrors: false,
    https: { rejectUnauthorized: false },
  });
  return { status: res.statusCode, text: String(res.body || ''), headers: res.headers || {} };
}

// enc-dec.app calls — plain guarded fetch (the VidLink lane transport;
// enc-dec.app answers plain TLS from Render — measured via /debug/rawfetch).
async function encDec(path, query) {
  return hopRetry(async function () {
  const url = API + path + (query ? '?' + query : '');
  const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');
  const res = await guardedProbeFetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* honest parse fail */ }
  if (!json || json.status !== 200 || !json.result) {
    throw new Error('enc-dec ' + path + ' failed: ' + String(text).slice(0, 120));
  }
  return json.result;
  });
}

async function encDecPost(path, body) {
  return hopRetry(async function () {
  const url = API + path;
  const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');
  const res = await guardedProbeFetch(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* honest parse fail */ }
  if (!json || json.status !== 200) {
    throw new Error('enc-dec ' + path + ' failed: ' + String(text).slice(0, 120));
  }
  return json.result;
  });
}

// Parse the top RESOLUTION height out of a master m3u8 body. Pure function.
function topHeightFromMaster(m3u8Body) {
  if (!m3u8Body || typeof m3u8Body !== 'string') return null;
  let top = null;
  const re = /RESOLUTION=(\d+)x(\d+)/g;
  let m;
  while ((m = re.exec(m3u8Body)) !== null) {
    const h = parseInt(m[2], 10);
    if (Number.isFinite(h) && (top === null || h > top)) top = h;
  }
  return top;
}

// The server description badge ("Original audio, 4K") as fallback height. Pure.
function fallbackHeightFromDesc(desc) {
  const s = String(desc || '').toLowerCase();
  if (s.includes('4k')) return 2160;
  if (s.includes('1440')) return 1440;
  return null;
}

// Task-625 law parity (vidlink.cjs): retry EVERY hop — the shared enc-dec.app
// + vidup endpoints 500/502 stochastically under concurrent resolve load
// (measured live: the first addon-context round drew a servers POST 500 that
// zeroed the whole source). Bounded 2 retries with small backoff, honest
// failure after.
// Time-budgeted ladder: vidup's CF edge flaps in short windows (measured
// live: a 4-attempt/8s ladder loses to a ~10s flap; the same resolve minutes
// later is 3/3 green). Retry until the ladder budget expires — it rides out
// flap windows statistically within the adapter guard.
const HOP_BUDGET_MS = 15000;
const HOP_BACKOFF_MS = 600;
// vidup's API 500s correlate with request bursts (measured: standalone 100% ok,
// addon-context 86-source races draw 500s). Pace hops + jittered escalating
// backoff instead of tight re-hits on the same edge.
const HOP_PACE_MS = 150;
let lastHopAt = 0;
async function hopPace() {
  const now = Date.now();
  const wait = lastHopAt + HOP_PACE_MS - now;
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastHopAt = Date.now();
}
async function hopRetry(fn, label) {
  const t0 = Date.now();
  let lastErr = null;
  let attempt = 0;
  while (Date.now() - t0 < HOP_BUDGET_MS) {
    try {
      await hopPace();
      return await fn();
    } catch (e) {
      lastErr = e;
      attempt++;
      const jitter = Math.round(Math.random() * 300);
      await new Promise(r => setTimeout(r, Math.min(HOP_BACKOFF_MS * attempt, 2000) + jitter));
    }
  }
  throw new Error(label + ' failed after ' + attempt + ' attempts/' + (Date.now() - t0) + 'ms: ' + (lastErr?.message || lastErr));
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise(function (_resolve, reject) {
      setTimeout(function () { reject(new Error(label + ' timeout ' + ms + 'ms')); }, ms);
    }),
  ]);
}

// ─── Core flow ───
async function resolveVidup(tmdbId, mediaType, seasonNum, episodeNum) {
  const _t0 = Date.now();
  // 1. embed page (CF TLS class — got-scraping; measured 403 on plain fetch)
  const pagePath = mediaType === 'tv'
    ? '/tv/' + tmdbId + '/' + seasonNum + '/' + episodeNum + '/'
    : '/movie/' + tmdbId + '/';
  const page = await hopRetry(async () => {
    const r = await gotFetch(BASE + pagePath, {
      headers: { Referer: REFERER, Accept: 'text/html,application/xhtml+xml' },
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      timeoutMs: 20000,
    });
    if (r.status !== 200) throw new Error('page ' + r.status);
    return r;
  }, 'vidup page');
  if (page.status !== 200) throw new Error('vidup page ' + page.status);
  const jar = cookieFromGot(page);
  const m = page.text.match(/\\\"(?:en|token)\\\":\\\"(.*?)\\\"/);
  if (!m) throw new Error('vidup token extract failed');
  const en = m[1];

  // 2. stage-1 encrypt → site POST (sample posts an EMPTY body with CSRF+cookie)
  const parts1 = await encDec('/enc-vidup', 'text=' + encodeURIComponent(en) + '&stage=1');
  if (!parts1 || !parts1.stage1) throw new Error('vidup stage1 missing');
  const H1 = {
    Referer: REFERER,
    Origin: ORIGIN,
    'X-Requested-With': 'XMLHttpRequest',
    'X-CSRF-Token': parts1.token,
    Cookie: jar,
    Accept: '*/*',
  };
  const r1 = await hopRetry(async () => {
    const r = await gotFetch(parts1.stage1, { method: 'POST', headers: H1, timeoutMs: 20000 });
    if (r.status !== 200 || !r.text) throw new Error('stage1 POST ' + r.status);
    const head = String(r.text).slice(0, 40);
    if (/^\s*</.test(head) || head.includes('<html')) throw new Error('stage1 POST returned HTML (session/CSRF mismatch): ' + head.replace(/\n/g, '|'));
    return r;
  }, 'vidup stage1 POST');

  // 3. stage-2 encrypt → {servers, stream, token}
  const parts2 = await encDec('/enc-vidup', 'text=' + encodeURIComponent(r1.text) + '&stage=2');
  if (!parts2 || !parts2.stream || !parts2.servers) throw new Error('vidup stage2 missing');
  const H2 = Object.assign({}, H1, { 'X-CSRF-Token': parts2.token });

  // 4. POST servers → dec → roster
  const r2 = await hopRetry(async () => {
    const r = await gotFetch(parts2.servers, { method: 'POST', headers: H2, timeoutMs: 20000 });
    if (r.status !== 200 || !r.text) throw new Error('servers POST ' + r.status + ' elapsed=' + (Date.now() - _t0) + 'ms url=' + String(parts2.servers).slice(0, 90) + ' body=' + String(r.text).slice(0, 120).replace(/\n/g, '|') + ' rh=' + JSON.stringify(Object.fromEntries(Object.entries(r.headers || {}).filter(([k]) => ['server','cf-ray','content-type','x-served-by','via'].includes(k)))));
    if (/^\s*</.test(String(r.text).slice(0, 40))) throw new Error('servers POST returned HTML: ' + String(r.text).slice(0, 80).replace(/\n/g, '|'));
    return r;
  }, 'vidup servers POST');
  const roster = await encDecPost('/dec-vidup', { text: r2.text });
  if (!Array.isArray(roster) || roster.length === 0) throw new Error('vidup servers empty');

  // 5. per server: POST {stream}/{data} → dec → {url, tracks, noReferrer}
  const streams = [];
  for (const sv of roster.slice(0, 4)) {
    try {
      if (!sv || !sv.data) continue;
      const r3 = await hopRetry(async () => {
        const r = await gotFetch(parts2.stream + '/' + sv.data, { method: 'POST', headers: H2, timeoutMs: 20000 });
        if (r.status !== 200 || !r.text) throw new Error('stream POST ' + r.status);
        return r;
      }, 'vidup stream POST');
      if (r3.status !== 200 || !r3.text) continue;
      const payload = await encDecPost('/dec-vidup', { text: r3.text });
      if (!payload || typeof payload.url !== 'string' || !payload.url.startsWith('http')) continue;
      // Adopted-from-upstream URL: ship-gate before return (Task-343 law)
      let streamUrl;
      try { streamUrl = assertPublicProbeUrl(payload.url); } catch { continue; }

      // 6. master probe — honest ladder height + playability verdict.
      //    goldenkite requires the vidup Referer (measured 403 without).
      let height = fallbackHeightFromDesc(sv.description);
      let playable = true;
      try {
        const masterUrl = assertPublicProbeUrl(payload.url);
        const mr = await gotFetch(masterUrl, {
          headers: payload.noReferrer ? { 'User-Agent': UA } : { Referer: REFERER, 'User-Agent': UA },
          timeoutMs: 12000,
        });
        if (mr.status === 404) { playable = false; } // measured dead lane (Viper)
        else if (mr.status === 200 && mr.text.includes('#EXTM3U')) {
          const top = topHeightFromMaster(mr.text);
          if (top) height = top;
        }
        // other statuses: keep the card with fallback height (client lane may
        // still play from the user's residential IP — the Task-623 doctrine)
      } catch { /* probe failure keeps the fallback-height card */ }

      if (!playable) continue;

      // 7. subtitles — payload tracks: [{file, label}] → Stremio verbatim shape
      const subtitles = [];
      if (Array.isArray(payload.tracks)) {
        for (const t of payload.tracks.slice(0, 12)) {
          if (!t || !t.file) continue;
          try {
            const subUrl = assertPublicProbeUrl(t.file);
            subtitles.push({ id: 'vidup', url: subUrl, lang: String(t.label || t.language || 'English') });
          } catch { /* fail-closed per track */ }
        }
      }

      streams.push({
        url: streamUrl,
        quality: height ? height + 'p' : 'HLS',
        title: 'VidUp ' + (sv.name || 'Server') + (height ? ' ' + height + 'p' : ''),
        headers: payload.noReferrer ? undefined : { Referer: REFERER, 'User-Agent': UA },
        subtitles,
        serverName: sv.name,
      });
    } catch (e) {
      // honest per-server failure — never kill the whole resolve
      console.error('[vidup] server lane failed: ' + (e?.message || e));
    }
  }
  return streams;
}

// Public entry — mirrors vidlink.cjs getStreams(tmdbId, mediaType, season, episode).
async function getStreams(tmdbId, mediaType, seasonNum, episodeNum) {
  try {
    return await withTimeout(
      resolveVidup(tmdbId, mediaType === 'tv' ? 'tv' : 'movie', seasonNum || null, episodeNum || null),
      60000,
      'vidup resolve',
    );
  } catch (e) {
    console.error('[vidup] getStreams error: ' + (e?.message || e));
    return [];
  }
}

module.exports = { getStreams, topHeightFromMaster, fallbackHeightFromDesc };
