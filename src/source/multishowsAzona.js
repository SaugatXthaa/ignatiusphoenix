// src/source/multishowsAzona.js
// Task 150 (rebased integration): measured multishows.top chain library —
// wsidchk challenge solver + Livewire search + item/episode resolution +
// azonahub(filesforever/iqsmartgames→Earnvids) chains, every card
// ship-time validated. Used as a FALLBACK by src/source/MultiShows.js when
// the Task 173 nuvio provider (gdmirrorbot UpnShare/StreamP2P AES chain)
// returns zero streams — the site's current "Multi Server • MultiShows"
// rows mostly route through short.azonahub.biz → cloud.azonahub.biz
// (CF soft-gate that passes with the short hop's cookies) → TOXcloud
// currentServers → Earnvids signed multi-audio HLS, which the AES chain
// does not cover (measured: doing-life 0 stream(s) via provider, 1
// validated 1080p multi-audio card via this library).

// src/source/Multishows.js
// multishows.top — multi-server movies / series / anime portal (Laravel Livewire)
//
// Task 150 reverse engineering — every step measured live from this egress
// before implementation (scripts/ms_*.mjs probes):
//
//   1. SITE GATE: the site sits behind a two-layer protection.
//      a) "wsidchk" JS challenge (openresty): GET / returns a challenge page
//         embedding id/ts + two JSFuck-style arithmetic expressions; a real
//         browser waits ~1s (setTimeout 0x3e8) then GETs a verify path with
//         wsidchk=<sum> and receives the `wssplashchk` cookie (~1h validity,
//         expiry embedded in the value). Server REJECTS verify requests that
//         arrive faster than the browser's 1s delay (measured 404 on instant,
//         302+cookie at 1.2s). Solver below replicates it programmatically.
//      b) Imunify360 bot-protection: plain node-fetch TLS fingerprints get
//         403 "Access denied by Imunify360" on subpages — got-scraping's
//         Chrome TLS fingerprint passes everywhere (measured). The cookie
//         is fingerprint-bound: solve and fetch through the SAME client.
//   2. SEARCH: the site is Livewire — POST /livewire/update with the
//      search-component snapshot (from any page) + updates {q: query} +
//      session cookies (XSRF-TOKEN etc.) returns effects.html with result
//      links /movie/{slug}, /tv-show/{slug} (measured: "frieren" →
//      /tv-show/frieren-beyond-journey-s-end).
//   3. SERVERS: movie/tv-show pages embed a Livewire watch-component whose
//      snapshot carries `videos` = [[{label,type,link},…]] — label like
//      "Multi Server • BluRay" / "4K HEVC" / "Tryl", type "embed"|"hls",
//      link = /embed/{rowId}. Episode pages: /episode/{slug}/{s}-{e}
//      (server-rendered for the displayed season; other seasons reachable
//      via the season-component's updateSeason('<tmdbSeasonId>') call).
//   4. EMBED CHAINS (measured live):
//      type=hls  → /embed/{id} page contains <source src="{direct}"> —
//                  pixeldrain-family direct HLS. Files rotate out frequently
//                  (measured 404s) → per-card ship-time validation.
//      type=embed→ /embed/{id} wraps an inner iframe:
//        filesforever.link → 302 pro.iqsmartgames.com/embed/{key} →
//          POST /embedhelper2.php (sid=key) → { mresult: base64 JSON with
//          per-provider file ids (flls/smwh/abys/upnshr/strmp2) } →
//          flls (Earnvids): morencius.com/v/{id} page packs its jwplayer
//          config with the p,a,c,k,e,d packer → signed acek-cdn master.m3u8
//          (measured 200 #EXTM3U, 1080p, MULTI-AUDIO hi+en + eng .vtt).
//        short.azonahub.biz → 302 cloud.azonahub.biz (CF gate passes when
//          the short's cookies ride along — measured 200 "TOXcloud Player")
//          → currentServers JSON lists abyss/streamhg/earnvids/streamp2p/
//          rpmshare/upnshare/streamtape ids → streamtape.com/e/{id} page
//          hides /streamtape.com/get_video?…&token=… direct links.
//        gdmirrorbot.nl — NXDOMAIN (dead); strmup.to — multi-hop ad-wall
//          (ww-N rotating nodes); abyss SoTrym blob — encrypted media not
//          extractable server-side. These chains are skipped honestly.
//   5. FAIL-HONEST: every candidate stream is validated from this egress at
//      ship time (AniSnatch/Animo pattern) — a dead/expired file never
//      becomes a card. Labels feed height/bytes/audio metadata.

import { CountryCode, Format } from '../types.js';
import { TmdbId } from '../utils/index.js';

const SITE = 'https://multishows.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Debug tracing (MS_DEBUG=1) — production-silent by default.
const MS_DEBUG = process.env.MS_DEBUG === '1';
const dbg = (...args) => { if (MS_DEBUG) console.log('[MultiShows]', ...args); };

// ---------------------------------------------------------------- site client

// wssplashchk cookie cache (module-level — shared across instances/restarts
// of the resolver within one process). Expiry is embedded in the cookie
// value: <token>.<expiryEpochSeconds>.<flag>
let siteCookie = '';
let cookieExpiry = 0;
let solving = null;

function jsfuckArith(expr) {
  if (!/^[+!()[\]\d\s]+$/.test(expr)) throw new Error('unsafe challenge expr');
  // eslint-disable-next-line no-new-func
  return Function(`"use strict"; return (+${expr});`)();
}

function readCookieExpiry(cookie) {
  const parts = String(cookie).split('=').pop().split('.');
  const t = Number(parts[1]);
  return Number.isFinite(t) ? t : 0;
}

// got-scraping defaults to HTTP/2; upstream GOAWAYs on session reuse then
// turn every later request of the merged round into
// "New streams cannot be created after receiving a GOAWAY" (measured under
// 68-source parallelism). Force HTTP/1.1 and retry transient socket errors
// once — GOAWAY/ETIMEDOUT/ECONNRESET class.
const TRANSIENT = /GOAWAY|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up/i;

async function gsCall(method, url, options) {
  const { gotScraping } = await import('got-scraping');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await gotScraping[method](url, options);
    } catch (e) {
      lastErr = e;
      if (attempt === 0 && TRANSIENT.test(String(e && e.message))) {
        await new Promise(r => setTimeout(r, 500));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

async function gsGet(url, { headers = {}, timeoutMs = 20000, followRedirect = true } = {}) {
  const res = await gsCall('get', url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    followRedirect,
    http2: false,
    https: { rejectUnauthorized: false },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, body: res.body.toString(), headers: res.headers };
}

async function gsPost(url, body, { headers = {}, timeoutMs = 25000, json = false } = {}) {
  const res = await gsCall('post', url, {
    headers,
    ...(json ? { json: body } : { body }),
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    http2: false,
    https: { rejectUnauthorized: false },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, body: res.body.toString() };
}

// Solve the wsidchk challenge and return the wssplashchk cookie value.
async function solveChallenge() {
  const r0 = await gsGet(SITE + '/', { headers: { 'User-Agent': UA }, timeoutMs: 20000 });
  if (!r0.body.includes('wsidchk')) {
    // direct pass (no challenge) — nothing to solve
    return '';
  }
  const ts = ([...r0.body.matchAll(/'ts'\s*,\s*'(\d{10})'/g)].map(m => m[1]))[0];
  const vpath = (r0.body.match(/o='(\/[0-9a-z]{20,60})'/) || [])[1];
  const eM = r0.body.match(/e=\+((?:\((?:[^()]|\([^()]*\))*\))+)/);
  const lM = r0.body.match(/L=\+((?:\((?:[^()]|\([^()]*\))*\))+)/);
  if (!ts || !vpath || !eM || !lM) throw new Error('multishows: challenge page shape changed');
  const wsidchk = jsfuckArith(eM[1]) + jsfuckArith(lM[1]);
  // The real browser waits 1000ms (setTimeout 0x3e8) before submitting;
  // the edge 404s faster arrivals (measured). 1.25s is safely above.
  await new Promise(r => setTimeout(r, 1250));
  const q = new URLSearchParams({ wsidchk: String(wsidchk), pdata: SITE, id: '7fa3b767c460b54a2be4d49030b349c7', ts, cttl: '0' });
  const r1 = await gsGet(SITE + vpath + '?' + q.toString(), { headers: { 'User-Agent': UA, Referer: SITE + '/' }, timeoutMs: 20000, followRedirect: false });
  const setc = (r1.headers && r1.headers['set-cookie']) || [];
  const raw = (Array.isArray(setc) ? setc : [setc]).map(c => String(c)).find(c => c.startsWith('wssplashchk='));
  if (!raw) throw new Error('multishows: challenge solve failed (' + r1.status + ')');
  return raw.split(';')[0];
}

// Full cookie jar: challenge cookie + Livewire session cookies. The session
// cookies (XSRF-TOKEN, multishows_session) are REQUIRED for the Livewire
// search POST (419 without them — measured).
const jar = { session: new Map() };
let jarWarmedAt = 0;
const JAR_TTL = 10 * 60 * 1000;

function cookieHeader() {
  const parts = [];
  if (siteCookie) parts.push(siteCookie);
  for (const [k, v] of jar.session) parts.push(`${k}=${v}`);
  return parts.join('; ');
}

function absorbSetCookie(headers) {
  const setc = (headers && headers['set-cookie']) || [];
  for (const c of (Array.isArray(setc) ? setc : [setc])) {
    const kv = String(c).split(';')[0];
    const i = kv.indexOf('=');
    if (i <= 0) continue;
    const name = kv.slice(0, i).trim();
    if (name === 'wssplashchk') { siteCookie = kv; cookieExpiry = readCookieExpiry(kv); }
    else jar.session.set(name, kv.slice(i + 1).trim());
  }
}

export async function ensureSiteAccess(force = false) {
  const now = Date.now();
  if (!force && siteCookie && cookieExpiry > Math.floor(now / 1000) + 120 && jarWarmedAt + JAR_TTL > now) return;
  if (!force && solving) return solving;
  solving = (async () => {
    try {
      if (force || !siteCookie || cookieExpiry <= Math.floor(Date.now() / 1000) + 120) {
        siteCookie = await solveChallenge();
      }
      // warm the Livewire session (fresh session cookies)
      const r = await gsGet(SITE + '/', { headers: { 'User-Agent': UA, ...(siteCookie ? { Cookie: siteCookie } : {}) }, timeoutMs: 25000 });
      jar.session.clear();
      absorbSetCookie(r.headers);
      jarWarmedAt = Date.now();
    } finally {
      solving = null;
    }
  })();
  return solving;
}

const CHALLENGE_MARKERS = ['wsidchk', 'One moment, please'];
const isChallenge = (body) => CHALLENGE_MARKERS.some(m => body && body.includes(m));

// Authenticated site GET with automatic challenge re-solve on hit.
export async function msFetch(path, { headers = {}, timeoutMs = 25000 } = {}) {
  const url = path.startsWith('http') ? path : SITE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    await ensureSiteAccess(attempt > 0);
    const r = await gsGet(url, { headers: { 'User-Agent': UA, Referer: SITE + '/', Accept: 'text/html,*/*', ...cookieHeader() ? { Cookie: cookieHeader() } : {}, ...headers }, timeoutMs });
    if (isChallenge(r.body)) continue; // re-solve and retry once
    absorbSetCookie(r.headers);
    return r;
  }
  return { status: 503, body: '', headers: {} };
}

// ------------------------------------------------------------------- parsers

function unescapeEntities(html) {
  return String(html)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

// Extract the watch-component `videos` JSON: [["label",…]] nested shape —
// videos = [ [ [server, {s:arr}], … ], {s:arr} ] (measured, Task 150).
function extractServers(html) {
  const t = unescapeEntities(html);
  const vi = t.indexOf('"videos":[');
  if (vi < 0) return [];
  let depth = 0;
  let end = -1;
  for (let i = vi + 9; i < t.length; i++) {
    if (t[i] === '[') depth++;
    else if (t[i] === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  if (end < 0) return [];
  try {
    const parsed = JSON.parse(t.slice(vi + 9, end));
    const list = Array.isArray(parsed[0]) ? parsed[0] : [];
    return list
      .map(entry => (Array.isArray(entry) ? entry[0] : entry))
      .filter(v => v && v.label && v.link);
  } catch {
    return [];
  }
}

function extractCsrf(html) {
  return (String(html).match(/<meta name="csrf-token" content="([^"]+)"/) || [])[1];
}

function extractSearchSnapshot(html) {
  // Match on the RAW html (the snapshot value carries &quot; entities —
  // decoding first would terminate the capture at the first inner quote),
  // then decode the captured group.
  for (const m of String(html).matchAll(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g)) {
    if (m[1].includes('search-component')) return unescapeEntities(m[1]);
  }
  return null;
}

// -------------------------------------------------------------------- search

function scoreMatch(name, year, meta, wantsTv, slug) {
  const target = String(meta.title || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  const cand = String(name || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (!target || !cand) return -1;
  let score = 0;
  if (cand === target) score += 100;
  else if (cand.startsWith(target) || target.startsWith(cand)) score += 60;
  else {
    const tw = new Set(target.split(/\s+/));
    const cw = cand.split(/\s+/);
    const overlap = cw.filter(w => tw.has(w)).length;
    score += 40 * (overlap / Math.max(1, tw.size));
  }
  if (year && String(year) && String(cand).includes(String(year))) score += 0; // names rarely carry year
  const isTv = slug && slug.startsWith('/tv-show/');
  if (wantsTv && isTv) score += 25;
  if (!wantsTv && !isTv) score += 25;
  if (String(meta.originalTitle || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim() === cand) score += 30;
  return score;
}

async function searchItem(meta, wantsTv) {
  const home = await msFetch('/', { timeoutMs: 25000 });
  if (home.status !== 200) return null;
  const snap = extractSearchSnapshot(home.body);
  const csrf = extractCsrf(home.body);
  if (!snap || !csrf) return null;
  const q = String(meta.title || '');
  const r = await gsPost(SITE + '/livewire/update', {
    _token: csrf,
    components: [{ snapshot: snap, updates: { q }, calls: [] }],
  }, {
    json: true,
    headers: {
      'User-Agent': UA,
      Referer: SITE + '/',
      Cookie: cookieHeader(),
      'X-CSRF-Token': csrf,
      'X-Livewire': '',
      Accept: 'application/json',
    },
  });
  if (r.status !== 200) { dbg('livewire update status', r.status, r.body.slice(0, 120)); return null; }
  let html = '';
  try {
    const j = JSON.parse(r.body);
    html = (j.components && j.components[0] && j.components[0].effects && j.components[0].effects.html) || '';
  } catch {
    html = r.body;
  }
  const seen = new Set();
  let best = null;
  let bestScore = -1;
  for (const m of html.matchAll(/href="(https:\/\/multishows\.top\/(movie|tv-show)\/([a-z0-9-]+))"[\s\S]{0,900}?line-clamp-1">([^<]+)</g)) {
    const href = m[1];
    if (seen.has(href)) continue;
    seen.add(href);
    const title = m[4].replace(/&#0?39;/g, "'").trim();
    const score = scoreMatch(title, meta.year, meta, wantsTv, href.replace(SITE, ''));
    if (score > bestScore) { bestScore = score; best = href; }
  }
  dbg('search candidates:', seen.size, 'best score:', bestScore, best);
  if (best && bestScore >= 40) return best;
  return null;
}

// ------------------------------------------------------------------ episodes

// Show pages render one season's episode list; other seasons are reachable
// via the season-component's updateSeason('<seasonId>') Livewire call.
function parseSeasonButtons(html) {
  const t = unescapeEntities(html);
  const out = [];
  for (const m of t.matchAll(/updateSeason\('(\d+)'\)[^>]*>\s*Season\s*(\d+)\s*</gi)) {
    out.push({ id: m[1], season: Number(m[2]) });
  }
  return out;
}

function parseEpisodeLinks(html, slug) {
  const keys = new Set();
  for (const m of String(html).matchAll(new RegExp('/episode/' + slug + '/(\\d+-\\d+)', 'g'))) {
    keys.add(m[1]);
  }
  return [...keys];
}

async function fetchEpisodePage(showPath, slug, season, episode) {
  const wanted = `${season}-${episode}`;
  const show = await msFetch(showPath, { timeoutMs: 30000 });
  if (show.status !== 200) return null;
  const rendered = parseEpisodeLinks(show.body, slug);
  if (rendered.includes(wanted)) {
    const r = await msFetch(`/episode/${slug}/${wanted}`, { timeoutMs: 30000 });
    return r.status === 200 ? r.body : null;
  }
  // season switch via Livewire (S2+ of multi-season shows)
  const btn = parseSeasonButtons(show.body).find(b => b.season === Number(season));
  if (!btn) return null;
  const snapMatch = unescapeEntities(show.body).match(/wire:snapshot="([^"]+)"[^>]*wire:id="([^"]+)"/g) || [];
  let seasonSnap = null;
  for (const m of snapMatch) {
    const un = unescapeEntities(m);
    if (un.includes('season-component')) {
      seasonSnap = (un.match(/wire:snapshot="([^"]+)"/) || [])[1];
      break;
    }
  }
  const csrf = extractCsrf(show.body);
  if (!seasonSnap || !csrf) return null;
  const r = await gsPost(SITE + '/livewire/update', {
    _token: csrf,
    components: [{ snapshot: seasonSnap, updates: {}, calls: [{ method: 'updateSeason', params: [btn.id] }] }],
  }, {
    json: true,
    headers: {
      'User-Agent': UA,
      Referer: SITE + showPath,
      Cookie: cookieHeader(),
      'X-CSRF-Token': csrf,
      'X-Livewire': '',
      Accept: 'application/json',
    },
  });
  if (r.status !== 200) return null;
  try {
    const j = JSON.parse(r.body);
    const html = (j.components && j.components[0] && j.components[0].effects && j.components[0].effects.html) || '';
    const keys = parseEpisodeLinks(html, slug);
    if (!keys.includes(wanted)) return null;
  } catch {
    return null;
  }
  const ep = await msFetch(`/episode/${slug}/${wanted}`, { timeoutMs: 30000 });
  return ep.status === 200 ? ep.body : null;
}

// ----------------------------------------------------------- provider chains

const MS_UA = UA;

// p,a,c,k,e,d (Dean Edwards) unpacker — morencius/Earnvids players pack the
// jwplayer config with it; the signed acek-cdn master.m3u8 lives inside.
function unpackPackr(html) {
  const st = html.indexOf("eval(function(p,a,c,k,e,d)");
  if (st < 0) return [];
  const ps = html.indexOf("('", st) + 2;
  const pm = html.slice(ps).match(/([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
  if (!pm) return [];
  const radix = Number(pm[2]);
  const keys = pm[4].split('|');
  const out = pm[1].replace(/\b[0-9a-z]+\b/g, (tok) => {
    const i = parseInt(tok, radix);
    return (Number.isFinite(i) && i < keys.length && keys[i]) ? keys[i] : tok;
  });
  return [...new Set(out.match(/https?:\/\/[^\s"']+\.m3u8[^\s"']*/g) || [])];
}

function unpackVttTracks(html) {
  const st = html.indexOf("eval(function(p,a,c,k,e,d)");
  if (st < 0) return [];
  const ps = html.indexOf("('", st) + 2;
  const pm = html.slice(ps).match(/([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/);
  if (!pm) return [];
  const radix = Number(pm[2]);
  const keys = pm[4].split('|');
  const out = pm[1].replace(/\b[0-9a-z]+\b/g, (tok) => {
    const i = parseInt(tok, radix);
    return (Number.isFinite(i) && i < keys.length && keys[i]) ? keys[i] : tok;
  });
  const tracks = [];
  for (const m of out.matchAll(/https?:\/\/[^\s"']+\.vtt[^\s"']*/g)) {
    tracks.push(m[0]);
  }
  return [...new Set(tracks)];
}

async function gsPlainGet(url, { referer, timeoutMs = 15000, accept = '*/*' } = {}) {
  const res = await gsCall('get', url, {
    headers: { 'User-Agent': MS_UA, ...(referer ? { Referer: referer } : {}), Accept: accept },
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    http2: false,
    https: { rejectUnauthorized: false },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, body: res.body.toString(), rawHeaders: res.headers };
}

// Ship-time stream validation — fail-honest (AniSnatch/Animo pattern): a
// dead/expired file NEVER becomes a card.
const validateHls = async (streamUrl, referer) => {
  try {
    const res = await gsPlainGet(streamUrl, { referer, timeoutMs: 12000 });
    return res.status === 200 && res.body.trimStart().startsWith('#EXTM3U');
  } catch { return false; }
};

// mp4 validation via ranged GET (never downloads the body)
async function validateMp4WithRange(streamUrl, referer) {
  try {
    const res = await gsCall('get', streamUrl, {
      headers: {
        'User-Agent': MS_UA,
        ...(referer ? { Referer: referer } : {}),
        Range: 'bytes=0-2047',
      },
      timeout: { request: 12000 },
      throwHttpErrors: false,
      http2: false,
      https: { rejectUnauthorized: false },
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    if (res.statusCode >= 400) return false;
    const head = Buffer.from(res.body ? res.body.slice(0, 2048) : '', 'latin1').toString('latin1');
    const ct = String((res.headers && res.headers['content-type']) || '');
    if (/text\/html/i.test(ct) || /^\s*<(!DOCTYPE|html|\{)/i.test(head)) return false;
    return /video\/|octet-stream|binary/i.test(ct) || /^(FTV|[A-Z0-9]{4})/.test(head.slice(4, 8)) || head.length > 0;
  } catch { return false; }
}

// Chain A — filesforever.link → pro.iqsmartgames.com/embedhelper2.php →
// mresult (base64 provider ids) → Earnvids (morencius.com) → signed master.
async function resolveFilesForever(key) {
  const iq = await gsPlainGet(`https://pro.iqsmartgames.com/embed/${key}`, { referer: SITE + '/', timeoutMs: 20000 });
  if (iq.status !== 200) return null;
  const r = await gsPost('https://pro.iqsmartgames.com/embedhelper2.php',
    `sid=${encodeURIComponent(key)}&UserFavSite=&currentDomain=${encodeURIComponent('["multishows.top","pro.iqsmartgames.com"]')}`,
    {
      headers: {
        'User-Agent': MS_UA,
        Referer: `https://pro.iqsmartgames.com/embed/${key}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });
  if (r.status !== 200) return null;
  let mresult = null;
  try {
    const j = JSON.parse(r.body);
    if (j && j.mresult) mresult = JSON.parse(Buffer.from(j.mresult, 'base64').toString('utf8'));
  } catch { return null; }
  const fllsId = mresult && mresult.flls;
  if (!fllsId) return null;
  const ev = await gsPlainGet(`https://morencius.com/v/${fllsId}`, { referer: 'https://pro.iqsmartgames.com/', timeoutMs: 20000, accept: 'text/html' });
  if (ev.status !== 200 || ev.body.length < 2000) return null;
  const masters = unpackPackr(ev.body);
  if (!masters.length) return null;
  const vtts = unpackVttTracks(ev.body);
  return { master: masters[0], allMasters: masters, vtt: vtts[0] || null, referer: 'https://morencius.com/' };
}

// Chain B — short.azonahub.biz → cloud.azonahub.biz (CF soft-gate passes
// when the short hop's cookies ride along) → TOXcloud currentServers →
// streamtape direct link (ideoolink/botlink/robotlink hidden divs).
async function resolveAzonaHub(key) {
  const jarMap = new Map();
  const s1 = await gsPlainGet(`https://short.azonahub.biz/embed/${key}`, { referer: SITE + '/', timeoutMs: 20000 });
  const setc1 = (s1.rawHeaders && s1.rawHeaders['set-cookie']) || [];
  for (const c of (Array.isArray(setc1) ? setc1 : [setc1])) { const kv = String(c).split(';')[0]; const i = kv.indexOf('='); if (i > 0) jarMap.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); }
  const ck = [...jarMap.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  // cloud.azonahub.biz (CF soft-gate) — the short hop's cookies ride along
  const s2b = await gsCall('get', `https://cloud.azonahub.biz/embed/${key}`, {
    headers: { 'User-Agent': MS_UA, Referer: SITE + '/', ...(ck ? { Cookie: ck } : {}) },
    timeout: { request: 20000 },
    throwHttpErrors: false,
    http2: false,
    https: { rejectUnauthorized: false },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  if (s2b.statusCode !== 200) return null;
  const body = s2b.body.toString();
  const cm = body.match(/currentServers\s*=\s*(\[[\s\S]*?\]);/);
  if (!cm) return null;
  let servers = [];
  try { servers = JSON.parse(cm[1]); } catch { return null; }
  // Provider preference: earnvids (signed multi-audio HLS — measured 200
  // #EXTM3U with hi/en/ta/te tracks) over streamtape (dl endpoint 403s
  // server-side egresses — measured). Fail-honest per provider.
  const ev = servers.find(s => /earnvids/i.test(String(s.key || '') + String(s.name || '')) && s.url);
  if (ev) {
    const evId = ev.url.split('/').pop();
    const page = await gsPlainGet(`https://morencius.com/v/${evId}`, { referer: 'https://cloud.azonahub.biz/', timeoutMs: 20000, accept: 'text/html' });
    if (page.status === 200) {
      const masters = unpackPackr(page.body);
      const master = masters[0];
      if (master && await validateHls(master, 'https://morencius.com/')) {
        return { hls: master, referer: 'https://morencius.com/', vtt: unpackVttTracks(page.body)[0] || null };
      }
    }
  }
  const stape = servers.find(s => /streamtape/i.test(String(s.key || '') + String(s.name || '')) && s.url);
  if (stape) {
    const st = await gsPlainGet(stape.url, { referer: 'https://cloud.azonahub.biz/', timeoutMs: 20000, accept: 'text/html' });
    if (st.status === 200) {
      const dm = st.body.match(/get_video\?id=[A-Za-z0-9]+&expires=\d+&ip=[A-Za-z0-9]+&token=[A-Za-z0-9]+/);
      if (dm && await validateMp4WithRange(`https://streamtape.com/${dm[0]}`, 'https://streamtape.com/')) {
        return { mp4: `https://streamtape.com/${dm[0]}`, referer: 'https://streamtape.com/' };
      }
    }
  }
  return null;
}

// ---------------------------------------------------------- label → metadata

function heightFromLabel(label) {
  const l = String(label);
  if (/4k|2160|uhd/i.test(l)) return 2160;
  if (/1440/.test(l)) return 1440;
  if (/1080/.test(l)) return 1080;
  if (/720/.test(l)) return 720;
  if (/480/.test(l)) return 480;
  return 0;
}

function cleanServerLabel(label) {
  return String(label)
    .replace(/MultiShows/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[•|]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || 'Multi Server';
}

function bytesFromLabel(label) {
  const m = String(label).match(/([0-9]+(?:\.[0-9]+)?)\s*(GB|MB|gb|mb)/);
  if (!m) return 0;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.round(v * (/gb/i.test(m[2]) ? 1024 * 1024 * 1024 : 1024 * 1024));
}

// ------------------------------------------------------------- card building

function parseResolution(height, masterBody) {
  if (height) return height;
  if (masterBody) {
    const m = masterBody.match(/RESOLUTION=\d+x(\d+)/);
    if (m) return Number(m[1]);
  }
  return 0;
}


// ------------------------------------------------------- fallback entrypoint

// Resolve the item via the site (Livewire search + episode routing) and
// return validated Shape-A cards for every working chain. bestEffortSearch
// lets the caller pass an already-matched site path (from the provider's own
// search) to skip a duplicate Livewire round-trip.
export async function multiShowsFallbackCards(ctx, fetcher, tmdbId, name, year, isTv) {
  try {
    const meta = { title: name, year };
    const mediaType = isTv ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];
    const itemPath = await searchItem(meta, isTv);
    if (!itemPath) return [];
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    let pageHtml = null;
    if (mediaType === 'movie') {
      const r = await msFetch(itemPath, { timeoutMs: 30000 });
      pageHtml = r.status === 200 ? r.body : null;
    } else {
      pageHtml = await fetchEpisodePage(itemPath, itemPath.split('/').pop(), tmdbId.season, tmdbId.episode);
    }
    if (!pageHtml) return [];

    const servers = extractServers(pageHtml);
    if (!servers.length) return [];

    const chains = servers.map(s => ({ server: s, key: String(s.link).split('/').pop() }));
    const resolved = [];
    for (let i = 0; i < chains.length; i += 2) {
      const batch = chains.slice(i, i + 2);
      const settled = await Promise.all(batch.map(({ server, key }) =>
        resolveServerChain(server, key).catch(() => null)
      ));
      resolved.push(...settled);
      if (i + 2 < chains.length) await new Promise(r => setTimeout(r, 400));
    }

    const results = [];
    const seen = new Set();
    for (const r of resolved) {
      if (!r) continue;
      const card = buildFallbackCard(ctx, title, r);
      if (!card) continue;
      const key = card.url.href;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(card);
    }
    return results;
  } catch {
    return [];
  }
}

async function resolveServerChain(server, key) {
  if (server.type === 'hls') {
    const emb = await msFetch(`/embed/${key}`, { headers: { Accept: '*/*' }, timeoutMs: 20000 });
    if (emb.status !== 200) return null;
    const srcUrl = (emb.body.match(/<source\s+src="([^"]+)"/) || [])[1];
    if (!srcUrl) return null;
    if (!(await validateHls(srcUrl, SITE + '/'))) return null;
    let masterBody = '';
    try { masterBody = (await gsPlainGet(srcUrl, { referer: SITE + '/', timeoutMs: 12000 })).body; } catch {}
    return {
      kind: 'hls', url: srcUrl, referer: SITE + '/', serverLabel: server.label,
      height: parseResolution(heightFromLabel(server.label), masterBody),
      bytes: bytesFromLabel(server.label),
    };
  }

  const emb = await msFetch(`/embed/${key}`, { headers: { Accept: '*/*' }, timeoutMs: 20000 });
  if (emb.status !== 200) return null;
  const iframe = (emb.body.match(/iframe[^>]*src="([^"]+)"/) || [])[1];
  if (!iframe) return null;

  if (/filesforever\.link/i.test(iframe)) {
    const innerKey = iframe.split('/').pop().split('?')[0];
    const ff = await resolveFilesForever(innerKey).catch(() => null);
    if (!ff) return null;
    if (!(await validateHls(ff.master, ff.referer))) return null;
    let masterBody = '';
    try { masterBody = (await gsPlainGet(ff.master, { referer: ff.referer, timeoutMs: 12000 })).body; } catch {}
    return {
      kind: 'hls', url: ff.master, referer: ff.referer, serverLabel: server.label,
      height: parseResolution(heightFromLabel(server.label), masterBody),
      bytes: bytesFromLabel(server.label),
      multiAudio: /multi[\s+]*(audio|dub)/i.test(server.label) || /audio/i.test(masterBody),
      subtitleUrl: ff.vtt, subtitleReferer: ff.referer,
    };
  }

  if (/azonahub\.biz/i.test(iframe)) {
    const azKey = iframe.split('/').pop().split('?')[0];
    const az = await resolveAzonaHub(azKey).catch(() => null);
    if (!az) return null;
    if (az.hls) {
      let masterBody = '';
      try { masterBody = (await gsPlainGet(az.hls, { referer: az.referer, timeoutMs: 12000 })).body; } catch {}
      return {
        kind: 'hls', url: az.hls, referer: az.referer, serverLabel: server.label,
        height: parseResolution(heightFromLabel(server.label), masterBody),
        bytes: bytesFromLabel(server.label),
        multiAudio: /audio/i.test(masterBody),
        subtitleUrl: az.vtt, subtitleReferer: az.referer,
      };
    }
    return {
      kind: 'mp4', url: az.mp4, referer: az.referer, serverLabel: server.label,
      height: heightFromLabel(server.label), bytes: bytesFromLabel(server.label),
    };
  }
  return null;
}

function buildFallbackCard(ctx, title, r) {
  let parsed;
  try { parsed = new URL(r.url); } catch { return null; }
  const height = r.height || 0;
  const sizeTag = r.bytes ? ` ${Math.round(r.bytes / (1024 * 1024 * 1024) * 10) / 10}GB` : '';
  const qualityTag = height ? `${height}p` : '';
  const audioTag = r.multiAudio ? ' Multi-Audio' : '';
  let subtitles = [];
  if (r.subtitleUrl) {
    try {
      const subProxy = new URL('/proxy', ctx.hostUrl instanceof URL ? ctx.hostUrl : new URL(`https://${ctx.hostUrl}`));
      subProxy.searchParams.set('url', r.subtitleUrl);
      subProxy.searchParams.set('referer', r.subtitleReferer || r.referer);
      subtitles = [{ id: 'en', url: subProxy.href, lang: 'en', label: 'English' }];
    } catch { subtitles = []; }
  }
  return {
    url: parsed,
    ...(r.kind === 'hls' ? { format: Format.hls } : { format: Format.mp4 }),
    requestHeaders: r.referer ? { Referer: r.referer } : undefined,
    meta: {
      countryCodes: [CountryCode.multi],
      title: `${title} — [MultiShows ${cleanServerLabel(r.serverLabel)}]${qualityTag ? ` ${qualityTag}` : ''}${sizeTag}${audioTag}`,
      sourceId: 'multishows',
      sourceLabel: 'MultiShows',
      serverName: cleanServerLabel(r.serverLabel),
      ...(height && { height }),
      ...(r.bytes && { bytes: r.bytes }),
      ...(subtitles.length > 0 && { subtitles }),
    },
  };
}

// Test hooks
export const __msAzonaInternals = { searchItem, extractServers, resolveFilesForever, resolveAzonaHub, msFetch };
