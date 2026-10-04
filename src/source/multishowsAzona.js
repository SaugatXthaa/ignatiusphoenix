// src/source/multishowsAzona.js
// Task 175 rewire: measured multishows.top chain library — azonahub
// (filesforever/iqsmartgames→Earnvids) + TOXcloud + pixeldrain-hls chains,
// every card ship-time validated. Used as a FALLBACK by src/source/MultiShows.js
// when the Task 173 nuvio provider (gdmirrorbot UpnShare/StreamP2P AES chain)
// returns zero streams — the site's "Multi Server" rows route through several
// embed families and the AES chain covers only the upns/strp2p codes:
//
//   filesforever.link → pro.iqsmartgames.com/embedhelper2.php → mresult b64
//     → flls (Earnvids): morencius.com/v/{id} p,a,c,k,e,d page → signed
//       acek-cdn master.m3u8 (measured 200 #EXTM3U, 1080p, MULTI-AUDIO
//       hi+en + eng .vtt)
//   short.azonahub.biz → cloud.azonahub.biz (CF soft-gate passes with the
//     short hop's cookies) → TOXcloud currentServers → earnvids / streamtape
//   type=hls rows → /embed page <source src> pixeldrain-family direct HLS
//     (files rotate out frequently — measured 404s → per-card validation)
//
// TASK 175 TRANSPORT OWNERSHIP: search, detail/episode pages and embed pages
// are multishows.top pages — Render's egress is TCP-blocked by the site's
// host, so ALL of them go through the provider's shared fetchSitePage ladder
// (challenge session when the egress allows, allorigins relay otherwise) and
// its findTitle/getDetailEmbeds caches (src/nuvio/multishows.cjs). The
// fallback owns ONLY the downstream host chains (filesforever/iqsmartgames,
// morencius, azonahub, streamtape — none of which are TCP-blocked), which run
// direct from any egress. The duplicate site client this file used to carry
// (its own challenge solver + Livewire search) was removed: it could never run
// from Render and drifted from the provider's machinery.

// Task 150 reverse engineering — downstream chains (measured live from the
// sandbox egress before implementation, scripts/ms_*.mjs probes):
//
//   EMBED PAGE (/embed/<id>, fetched via the shared ladder) wraps one of:
//        - filesforever.link/embed/<key> → Chain A (iqsmartgames → Earnvids)
//        - short.azonahub.biz/embed/<key> → Chain B (azonahub → TOXcloud)
//        - gdmirrorbot.nl/embed/<sid> → provider's AES chain (NOT this file)
//        - <source src="{direct}"> → pixeldrain-family direct HLS (type=hls)
//   FAIL-HONEST: every candidate stream is validated from this egress at
//    ship time (AniSnatch/Animo pattern) — a dead/expired file never
//    becomes a card. Labels feed height/bytes/audio metadata.

import { createRequire } from 'module';
import { CountryCode, Format } from '../types.js';
import { TmdbId } from '../utils/index.js';

// The provider is CommonJS; resolve its shared page machinery through the
// repo's own node_modules root (got etc. stay ESM-resolvable for it).
const requireProvider = createRequire(import.meta.url);
const provider = requireProvider('../nuvio/multishows.cjs');
const { findTitle, getDetailEmbeds, fetchSitePage } = provider;

const SITE = 'https://multishows.top';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Debug tracing (MS_DEBUG=1) — production-silent by default.
const MS_DEBUG = process.env.MS_DEBUG === '1';
const dbg = (...args) => { if (MS_DEBUG) console.log('[MultiShows]', ...args); };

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

async function gsCall(method, url, options) {
  const { gotScraping } = await import('got-scraping');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await gotScraping[method](url, options);
    } catch (e) {
      lastErr = e;
      const msg = String(e && e.message);
      if (attempt === 0 && /GOAWAY|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up/i.test(msg)) {
        await new Promise(r => setTimeout(r, 500));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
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

// Resolve the item via the SHARED provider machinery (search + detail/episode
// page, cache-sharing with the provider's own pass) and return validated
// Shape-A cards for every working downstream chain. The provider's page
// caches make this cheap when both passes run in the same request.
export async function multiShowsFallbackCards(ctx, fetcher, tmdbId, name, year, isTv) {
  try {
    const mediaType = isTv ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];
    const match = await findTitle(name, year, isTv ? 'series' : 'movie');
    if (!match) return [];
    const detailPath = isTv
      ? `episode/${match.slug}/${tmdbId.season || 1}-${tmdbId.episode || 1}`
      : `movie/${match.slug}`;
    const { embeds } = await getDetailEmbeds(detailPath);
    if (!embeds.length) return [];
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const chains = embeds.map(s => ({ server: s, key: String(s.link).split('/').pop() }));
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
  // /embed/<id> is a multishows.top page — the shared ladder handles the
  // direct→relay transport (Render's egress is TCP-blocked by the site).
  const emb = await fetchSitePage(`/embed/${key}`);
  if (!emb || emb.length < 500) return null;

  if (server.type === 'hls') {
    const srcUrl = (emb.match(/<source\s+src="([^"]+)"/) || [])[1];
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

  const iframe = (emb.match(/iframe[^>]*src="(https?:\/\/[^"]+)"/) || [])[1];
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
  // gdmirrorbot rows belong to the provider's AES chain — not this file's job.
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
export const __msAzonaInternals = { resolveFilesForever, resolveAzonaHub };
