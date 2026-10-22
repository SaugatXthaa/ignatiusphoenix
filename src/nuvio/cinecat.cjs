'use strict';
// src/nuvio/cinecat.cjs
// ─── Cinecat (beta.cinecat.eu) all-in-one provider ──────────────────────────
//
// Cinecat is a P-Stream-family app (movie-web fork, SvelteKit). Its entire
// stream engine ships to the browser in one provider bundle; we lifted the
// provider definitions out of it (string tables custom-alphabet base64,
// rotations solved per-table on 2026-10-22) and re-implemented the anonymous,
// id-keyed legs in pure Node. No browser, no Turnstile widget, no cookies.
//
// LEGS (all JSON, per-leg 9s timeout, one parallel wave):
//
//   ZCDN    GET https://zcdn.bluevelvet.space/cdn?tmdb={tmdb}&type=movie|tv
//           [&season=&episode=]
//           → {ready:true,url:"…/master.m3u8"} | {ready:false,status:"queued"}
//           cinecat's own rank-9799 'ZCDN' provider (BD table, rotation 14).
//           Live-verified 2026-10-22 from sandbox: movie+TV 200 ready; anime
//           S1E1 202 "queued" → ready on poll. CORS_ALLOWED upstream.
//
//   FEB     GET https://febbox.andresdev.org/m/{imdbId}
//           GET https://febbox.andresdev.org/tv/{imdbId}/season/{s}/episode/{e}
//           header ui-token: <febbox ui cookie> (optional — anonymous OK)
//           → {streams:{'4k_hdr'|'4k'|'2160p'|'1080p'|'720p'|'480p'|'360p'|
//              'ORG'|'ORG[HDR]': url}}   (.m3u8 values = HLS master)
//           cinecat 'febbox' provider (fh table, rotation 29, base r(542)).
//           SuperStream-family engine — the same class Aether rides via the
//           fem gateway, but through cinecat's public andresdev proxy, so it
//           works WITHOUT a user token. 4k_hdr branch = 4K HDR HLS master.
//
//   XPRIME  GET https://backend.xprime.tv/{server}?id={tmdbId}&imdb={imdbId}
//           [&season=&episode=]&turnstile=
//           servers (cinecat $p fan-out + Jp() /servers): darkness primenet
//           primebox mary rage marant harbour fendi fox kraken phoenix
//           volkswagen pseudo
//           → {url: master.m3u8} | {streams:{q:{file,label}}} + {subtitles}
//           ah table, rotation 12. Turnstile sitekey 0x4AAAAAABgPwhrOT6x6sTjI
//           is browser-side only — the token is sent EMPTY; enforcement is
//           per-server, 401/403 → honest skip (no retry storm).
//
//   LUMEN   GET https://lul.aether.cx/movie/{tmdbId} | /tv/{tmdbId}/{s}/{e}
//           headers Referer: https://aether.cx/  Origin: https://aether.cx
//           → {playlist: master.m3u8}
//           cinecat 'lul' provider "Lumen" rank 268 (KD table, rotation 16).
//           TMDB-id keyed (unlike fembox.aether.cx which is the token'd Fem).
//
//   SUBS    GET https://sub.vdrk.site/v1/movie/{imdbId}
//           GET https://sub.vdrk.site/v1/tv/{imdbId}/{s}/{e}
//           → [{label:"Arabic",file:"https://cache.vdrk.site/...vtt"}]
//           cinecat's VDRK subtitle layer (sub.wyzie.io needs a key; vdrk is
//           keyless). Live-verified 2026-10-22: Dune2 movie 20+ langs, GoT
//           S1E1 multi-lang. Label→ISO mapped, provider subs win the lang slot.
//
//   ENGINE  (Task 311) — cinecat's own browser provider bundle vendored in
//           ./cinecat-engine/ and run in Node (see that README for the full
//           registry + measured gates). Covers the 9 named sources (Apollo 4K,
//           ZCDN, Nesterov, Velora, Vienna, Chase, Stellar, Tokyo, Shibuya) and
//           the 38 named embed servers incl. the Tokyo relays (Barcelona,
//           Marrakesh, Seville, Florence, Kyoto — SUB/DUB/HSUB variants) and
//           Nesterov's Moscow/Novo/Omsk. The engine computes the `_pk` PoW and
//           X-PS-Sig session signature itself (plain fetch is silently
//           rejected — measured). DC-egress-gated classes (zstream payloads,
//           tokyo decoys) are demoted/probed per the README evidence table.
//
// Output contract (consumed by src/source/Cinecat.js → buildStreamResults):
//   { url, quality, server, headers, subtitles:[{id,url,lang}],
//     audioTracks, hasMultipleAudio, releaseName }
//
const QUERY_TIMEOUT_MS = 9000;
const OVERALL_BUDGET_MS = 21000; // repo convention (callNuvioProvider 25s race)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ─── Task 311: vendored engine runner (lazy ES import from a CJS file) ──────
const path = require('path');
const ENGINE_RUNNER = path.join(__dirname, 'cinecat-engine', 'runner.mjs');
let _engineModPromise = null;
function getEngineModule() {
  if (!_engineModPromise) _engineModPromise = import(ENGINE_RUNNER);
  return _engineModPromise;
}

// Engine wave — one parallel wave inside the same overall budget as the legacy
// legs. Returns cinecat cards ({url, quality, server, headers, subtitles}).
async function legEngine({ tmdbId, mediaType, season, episode, imdbId, log }) {
  try {
    const m = await getEngineModule();
    return await m.getStreams({ tmdbId, mediaType, season, episode, imdbId, log });
  } catch (e) {
    log(`engine threw: ${e?.message || e}`);
    return [];
  }
}

const ZCDN_BASE = 'https://zcdn.bluevelvet.space';
const FEB_BASE = 'https://febbox.andresdev.org';
const XPRIME_BASE = 'https://backend.xprime.tv';
const XPRIME_SERVERS = [
  'darkness', 'primenet', 'primebox', 'mary', 'rage', 'marant',
  'harbour', 'fendi', 'fox', 'kraken', 'phoenix', 'volkswagen', 'pseudo',
];
const LUMEN_BASE = 'https://lul.aether.cx';
const VDRK_BASE = 'https://sub.vdrk.site';

// ─── tiny fetch helpers ──────────────────────────────────────────────────────
async function jfetch(url, { headers = {}, timeoutMs = QUERY_TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', ...headers },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    // drain-safe: read text then parse — small JSON payloads only
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON body */ }
    return { status: res.status, ok: res.ok, json, text };
  } finally {
    clearTimeout(timer);
  }
}

function slugTitle(s) {
  return String(s || '').trim();
}

// ─── leg 1: ZCDN (cinecat's own CDN resolver) ───────────────────────────────
async function legZcdn(tmdbId, mediaType, season, episode, log) {
  const qs = new URLSearchParams({ tmdb: String(tmdbId), type: mediaType });
  if (mediaType === 'tv') {
    qs.set('season', String(season || 1));
    qs.set('episode', String(episode || 1));
  }
  // queued titles (on-demand prep, anime measured) → poll up to 2×5s
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await jfetch(`${ZCDN_BASE}/cdn?${qs.toString()}`);
    if (r.status === 200 && r.json && r.json.ready && r.json.url) {
      // master verified 4-tier incl. 3840x2160 @16Mbps (2026-10-22) — the
      // 'up to 4K' ceiling marker feeds parseHeight → meta.height 2160
      return [{
        url: r.json.url,
        quality: 'Auto (HLS · up to 4K)',
        server: 'ZCDN',
        headers: {},
        subtitles: [],
      }];
    }
    if (r.json && r.json.ready === false) {
      log(`zcdn queued (attempt ${attempt + 1})`);
      if (attempt < 2) await new Promise((res) => setTimeout(res, 5000));
      continue;
    }
    log(`zcdn → HTTP ${r.status}`);
    return [];
  }
  return [];
}

// ─── leg 2: FEB — febbox.andresdev.org (cinecat's public febbox proxy) ──────
function febboxQualityCards(streams) {
  const cards = [];
  const entries = Object.entries(streams || {});
  // HLS branch — same ladder cinecat uses (4k_hdr first)
  const ladder = ['4k_hdr', '4k', '2160p', '1080p', '720p', '480p', '360p'];
  const hlsHit = ladder
    .map((q) => entries.find(([k]) => String(k).toLowerCase() === q))
    .find((hit) => hit && String(hit[1] || '').split('?')[0].toLowerCase().endsWith('.m3u8'));
  if (hlsHit) {
    const is4k = String(hlsHit[0]).toLowerCase().includes('4k') || hlsHit[0] === '2160p';
    cards.push({
      url: hlsHit[1],
      quality: is4k ? '4K HDR (HLS)' : 'Auto (HLS)',
      server: 'FEB',
      headers: {},
      subtitles: [],
    });
  }
  // mp4 branch — skip non-mp4 + vip_only.mp4 (cinecat parity)
  for (const [key, url] of entries) {
    const k = String(key);
    const u = String(url || '');
    if (!u.startsWith('http')) continue;
    if (!u.split('?')[0].toLowerCase().endsWith('.mp4')) continue;
    if (u.includes('/video/vip_only.mp4')) continue;
    let quality = null;
    if (k === 'ORG' || k === 'ORG[HDR]' || k.toLowerCase() === 'org_hdr') quality = k === 'ORG[HDR]' ? 'ORG HDR' : 'ORG';
    else if (/^4k$/i.test(k)) quality = '4K';
    else if (/^\d+p?$/i.test(k)) {
      const n = parseInt(k.replace(/[^0-9]/g, ''), 10);
      if (Number.isFinite(n) && n >= 360) quality = `${n}p`;
    }
    if (!quality) continue;
    cards.push({ url: u, quality, server: 'FEB', headers: {}, subtitles: [] });
  }
  return cards;
}

async function legFebbox(imdbId, mediaType, season, episode, uiToken, log) {
  if (!imdbId) return [];
  const path = mediaType === 'tv'
    ? `/tv/${imdbId}/season/${season || 1}/episode/${episode || 1}`
    : `/m/${imdbId}`;
  const headers = {};
  if (uiToken) headers['ui-token'] = uiToken;
  const r = await jfetch(`${FEB_BASE}${path}`, { headers });
  if (!r.ok || !r.json) {
    log(`febbox ${path.split('?')[0]} → HTTP ${r.status}`);
    return [];
  }
  if (r.json.error) {
    log(`febbox error: ${String(r.json.error).slice(0, 80)}`);
    return [];
  }
  if (!r.json.streams || typeof r.json.streams !== 'object') {
    log('febbox: no streams map');
    return [];
  }
  return febboxQualityCards(r.json.streams);
}

// ─── leg 3: XPRIME backend (13 servers) ─────────────────────────────────────
function xprimeSubtitleList(subs) {
  // shape A: { langLabel: fileUrl }  shape B: [{label,file}]
  const out = [];
  try {
    if (Array.isArray(subs)) {
      for (const s of subs) {
        if (s && s.file && s.label) out.push({ lang: String(s.label), url: String(s.file) });
      }
    } else if (subs && typeof subs === 'object') {
      for (const [lang, url] of Object.entries(subs)) {
        const u = typeof url === 'string' ? url : (url && url.file);
        if (u) out.push({ lang: String(lang), url: String(u) });
      }
    }
  } catch { /* defensive */ }
  return out;
}

async function legXprimeServer(server, tmdbId, imdbId, mediaType, season, episode, log) {
  const build = (id) => {
    const qs = new URLSearchParams({ id: String(id), turnstile: '' });
    if (imdbId) qs.set('imdb', String(imdbId));
    if (mediaType === 'tv') {
      qs.set('season', String(season || 1));
      qs.set('episode', String(episode || 1));
    }
    return `${XPRIME_BASE}/${server}?${qs.toString()}`;
  };
  let r = await jfetch(build(tmdbId));
  // Some servers key by imdb — retry once with the imdb id in ?id=
  if ((!r.ok || !r.json || (!r.json.url && !r.json.streams)) && imdbId) {
    r = await jfetch(build(imdbId));
  }
  if (!r.ok || !r.json) {
    log(`xprime/${server} → HTTP ${r.status}`);
    return [];
  }
  const data = r.json;
  if (data.error) {
    log(`xprime/${server}: ${String(data.error).slice(0, 60)}`);
    return [];
  }
  const subs = xprimeSubtitleList(data.subtitles).map((s) => ({ lang: s.lang, url: s.url }));
  const cards = [];
  if (data.url && String(data.url).startsWith('http')) {
    cards.push({ url: String(data.url), quality: 'Auto (HLS)', server: `XPrime ${server}`, headers: {}, subtitles: subs });
  }
  if (data.streams && typeof data.streams === 'object') {
    for (const [q, val] of Object.entries(data.streams)) {
      const u = typeof val === 'string' ? val : (val && (val.file || val.url));
      if (!u || !String(u).startsWith('http')) continue;
      let label = slugTitle((val && val.label) || q);
      // normalize bare heights ('1080' → '1080p', '4K' kept) so parseHeight picks it up
      if (/^\d{3,4}$/.test(label)) label = `${label}p`;
      cards.push({ url: String(u), quality: label || 'Auto', server: `XPrime ${server}`, headers: {}, subtitles: subs });
    }
  }
  return cards;
}

// ─── leg 4: Lumen — lul.aether.cx (cinecat 'lul' provider, rank 268) ────────
async function legLumen(tmdbId, mediaType, season, episode, log) {
  const path = mediaType === 'tv'
    ? `/tv/${tmdbId}/${season || 1}/${episode || 1}`
    : `/movie/${tmdbId}`;
  const r = await jfetch(`${LUMEN_BASE}${path}`, {
    headers: { Referer: 'https://aether.cx/', Origin: 'https://aether.cx' },
  });
  if (!r.ok || !r.json) {
    log(`lumen ${path} → HTTP ${r.status}`);
    return [];
  }
  const playlist = r.json.playlist || r.json.url;
  if (!playlist || !String(playlist).startsWith('http')) {
    log('lumen: no playlist');
    return [];
  }
  return [{
    url: String(playlist),
    quality: 'Auto (HLS)',
    server: 'Lumen',
    headers: { Referer: 'https://aether.cx/', Origin: 'https://aether.cx' },
    subtitles: [],
  }];
}

// ─── leg 5: VDRK subtitles (keyless, multi-language) ────────────────────────
const LANG_ISO = {
  english: 'en', arabic: 'ar', bengali: 'bn', bangla: 'bn', bulgarian: 'bg',
  catalan: 'ca', czech: 'cs', danish: 'da', german: 'de', greek: 'el',
  spanish: 'es', estonian: 'et', persian: 'fa', farsi: 'fa', finnish: 'fi',
  french: 'fr', galician: 'gl', gujarati: 'gu', hebrew: 'he', hindi: 'hi',
  croatian: 'hr', hungarian: 'hu', indonesian: 'id', icelandic: 'is',
  italian: 'it', japanese: 'ja', korean: 'ko', latvian: 'lv', lithuanian: 'lt',
  malay: 'ms', dutch: 'nl', nepali: 'ne', norwegian: 'no', punjabi: 'pa',
  polish: 'pl', portuguese: 'pt', brazilian: 'pt', romanian: 'ro',
  russian: 'ru', sinhala: 'si', slovak: 'sk', slovenian: 'sl', serbian: 'sr',
  swedish: 'sv', tamil: 'ta', telugu: 'te', thai: 'th', turkish: 'tr',
  ukrainian: 'uk', urdu: 'ur', vietnamese: 'vi', chinese: 'zh', mandarin: 'zh',
};

function vdrkLang(label) {
  const l = String(label || '').toLowerCase().replace(/\s*hi\d*$/, '').trim();
  for (const [name, iso] of Object.entries(LANG_ISO)) {
    if (l.includes(name)) return iso;
  }
  const m = l.match(/^([a-z]{2})\b/);
  return m ? m[1] : l.slice(0, 2) || 'en';
}

async function legVdrkSubs(imdbId, mediaType, season, episode, log) {
  if (!imdbId) return [];
  const path = mediaType === 'tv'
    ? `/v1/tv/${imdbId}/${season || 1}/${episode || 1}`
    : `/v1/movie/${imdbId}`;
  const r = await jfetch(`${VDRK_BASE}${path}`);
  if (!r.ok || !Array.isArray(r.json)) {
    log(`vdrk ${path} → HTTP ${r.status}`);
    return [];
  }
  return r.json
    .filter((s) => s && s.file && String(s.file).startsWith('http'))
    .map((s) => ({ lang: vdrkLang(s.label), url: String(s.file) }));
}

// ─── merge + orchestration ──────────────────────────────────────────────────
function mergeSubs(providerSubs, vdrkSubs) {
  const out = [];
  const seen = new Set();
  const push = (lang, url) => {
    const l = String(lang || 'en').toLowerCase().slice(0, 5) || 'en';
    if (seen.has(l)) return;
    seen.add(l);
    out.push({ id: l, url, lang: l });
  };
  for (const s of providerSubs || []) push(s.lang, s.url);
  for (const s of vdrkSubs || []) push(s.lang, s.url);
  return out.slice(0, 20);
}

async function getStreams(tmdbId, mediaType, season, episode, extra = {}) {
  const t0 = Date.now();
  const log = extra.log || (() => {});
  const imdbId = extra.imdbId || '';
  const uiToken = extra.uiToken || '';
  const type = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';

  const jobs = [];
  // zcdn + lumen + febbox + ENGINE (Task 311: 9 named sources wave) + subs
  jobs.push(legZcdn(tmdbId, type, season, episode, log).catch((e) => { log(`zcdn threw: ${e?.message || e}`); return []; }));
  jobs.push(legLumen(tmdbId, type, season, episode, log).catch((e) => { log(`lumen threw: ${e?.message || e}`); return []; }));
  jobs.push(legFebbox(imdbId, type, season, episode, uiToken, log).catch((e) => { log(`febbox threw: ${e?.message || e}`); return []; }));
  jobs.push(legEngine({ tmdbId, mediaType: type, season, episode, imdbId, log }));
  const subsJob = legVdrkSubs(imdbId, type, season, episode, log).catch(() => []);
  // xprime fan-out — one wave, allSettled
  const xprimeJobs = XPRIME_SERVERS.map((srv) =>
    legXprimeServer(srv, tmdbId, imdbId, type, season, episode, log).catch(() => []));

  const [[zcdn, lumen, febbox, engineCards], vdrkSubs, xprimeSettled] = await Promise.all([
    Promise.all(jobs),
    subsJob,
    Promise.allSettled(xprimeJobs),
  ]);

  const vdrk = vdrkSubs || [];
  const cards = [];
  for (const group of [...zcdn, ...lumen, ...febbox, ...(engineCards || [])]) cards.push(group);
  let xprimeHits = 0;
  for (const res of xprimeSettled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value) && res.value.length) {
      cards.push(...res.value);
      xprimeHits++;
    }
  }

  // attach merged subs (provider-provided first, vdrk fills the rest)
  const byServerSubs = new Map();
  for (const c of cards) {
    if (!byServerSubs.has(c.server)) byServerSubs.set(c.server, c.subtitles || []);
  }
  for (const c of cards) {
    c.subtitles = mergeSubs(byServerSubs.get(c.server) || [], vdrk);
  }

  // URL dedupe (xprime servers often share the same CDN master). Payload-style
  // relays (zstream ?payload=, velora ?q=) encode the resource in the query —
  // dedupe those on the FULL url (Task 311: nesterov Moscow/Novo/Omsk would
  // otherwise collapse onto the shared /?payload= path).
  const seen = new Set();
  const deduped = cards.filter((c) => {
    const key = /[?&](payload|q)=/.test(String(c.url)) ? String(c.url) : String(c.url).split('?')[0];
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  log(`cinecat legs done in ${Date.now() - t0}ms: ${deduped.length} cards ` +
      `(zcdn=${zcdn.length} lumen=${lumen.length} febbox=${febbox.length} engine=${(engineCards || []).length} xprimeServers=${xprimeHits} subs=${vdrk.length})`);
  return deduped;
}

module.exports = { getStreams, _internals: { febboxQualityCards, vdrkLang, mergeSubs, legZcdn, legFebbox, legXprimeServer, legLumen, legVdrkSubs } };
