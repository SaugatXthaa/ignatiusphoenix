'use strict';
const { boundedFetchText } = require('../utils/bounded-read.cjs'); // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 390 (audit-cf-run1: got-tier Cinecat jfetch leg family): bare fetch legs ride the shared guarded probe (entry+DNS+per-hop+final-hop egress policy)
const { guardedProbeFetch } = require('../utils/guardedProbe.cjs');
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
//   TOKYO   (Task 312 — the direct-protocol angle) — the engine's tokyo source
//           fast-fails on DC egress (discovery `stream.hls.lol/tokyo` answers
//           403 {"error":"forbidden"} to datacenter IPs, key or no key —
//           measured IP-class gate, not CF WAF). But the relay it feeds —
//           `stream.hls.lol/kyoto?anilistId=<n>&episode=<n>[&lang=sub|dub]` —
//           ANSWERS DC egress 200 with a title-correct mint (kind:hls,
//           audioLang ja/en, ~8h expiresAt, 8-10 labeled subtitle payload
//           relays; lang=hsub rejected "lang must be sub or dub"; unknown id
//           404; movies work with episode=1). The mint's totallyacdn.org
//           payload URL is payload-existence class (nesterov doctrine): the
//           mint is server-verified, but the payload TREE resolves only on
//           device-class IPs — DC egress gets the hm-decoy splash at every
//           measured shape (bare /?payload= 302s to a youtube decoy; the
//           /cdn-m3u8 variant + atlantic.st Referer answers 200 #EXTM3U but
//           the tree references atlantic.st/edge-<hex>/ = the decoy splash,
//           which the /proxy placeholder guard correctly 502s). So cards ship
//           the RAW mint URL direct (no /proxy) and the PLAYER's own IP
//           resolves it — the same URL shape cinecat's own site serves its
//           browser users. AniList ids are never guessed: graphql.anilist.co
//           title search (season-aware for S≥2, format-filtered, ≥75 score)
//           and a wrong-show guard compares the mint title against the mapped
//           entry's own titles. Frieren S1E1 (sub+dub, 8 subs), Oshi no Ko
//           S2E1 (season-aware sequel mapping), Your Name (movie) all minted
//           correct (measured 2026-10-22).
//
// Output contract (consumed by src/source/Cinecat.js → buildStreamResults):
//   { url, quality, server, headers, subtitles:[{id,url,lang}],
//     audioTracks, hasMultipleAudio, releaseName }
//
const QUERY_TIMEOUT_MS = 9000;
// Task 314: this constant was previously dead (defined, never read) with a
// stale comment claiming a callNuvioProvider 25s race — a race Cinecat.js
// does NOT ride (it calls the provider directly; the real outer races are the
// resolver's per-source 35s floor / configured ceiling and the client budget).
// It now names the env-tunable overall budget the tokyo-kyoto leg deadline is
// clipped against (anime-critical leg — see withLegTimeout call in getStreams).
// Task 320 (user: "raise the anime cinecat budget on prod"): 33s → 40s — the
// anime wave (fem /info oracle + gateway window + module rung + engine + the
// anime-only tokyo-kyoto leg) measured 36-40s under 0.1-CPU contention, so
// the 33s internal budget clipped the tokyo leg hardest (flappy round class).
// 40s lets the wave finish; whatever lands past the resolver's per-source
// race still caches per-source and serves the next open (Task 299 doctrine).
// Env override wins (render.yaml now arms CINECAT_BUDGET_MS=40000 too).
const OVERALL_BUDGET_MS = Math.max(21000,
  parseInt(process.env.CINECAT_BUDGET_MS, 10) || 40000);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ─── Task 311: vendored engine runner (lazy ES import from a CJS file) ──────
const path = require('path');
// Task 350: the shared dual-rung febbox token memo (markGood/markEmpty) —
// legFebbox/legFem walk the candidate list and credit the rung that produced
// content, keeping repeat resolves single-dial.
const { markFebboxTokenGood, markFebboxTokenEmpty, febboxCookieAllowedHost } = require('../utils/febboxToken.cjs'); // Task 390: cookie host binding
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
const KYOTO_BASE = 'https://stream.hls.lol/kyoto'; // Task 312: DC-open relay (tokyo discovery is the IP-gated hop)
const ANILIST_GQL = 'https://graphql.anilist.co';

// ─── tiny fetch helpers ──────────────────────────────────────────────────────
async function jfetch(url, { headers = {}, timeoutMs = QUERY_TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await guardedProbeFetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', ...headers },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    // drain-safe: read text then parse — small JSON payloads only
    const text = await boundedFetchText(res)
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

// ─── Task 312: AniList mapping (never guessed — graphql.anilist.co search) ──
function normTok(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const ANILIST_FORMATS_SERIES = new Set(['TV', 'TV_SHORT', 'ONA', 'OVA']);
const ANILIST_FORMATS_MOVIE = new Set(['MOVIE']);

const anilistCache = new Map(); // key → { media, ts } (30min, bounded)

async function anilistSearch(query, timeoutMs) {
  const gql = 'query($search: String){ Page(page:1, perPage:10){ media(type: ANIME, search:$search, '
    + 'sort:[SEARCH_MATCH, POPULARITY_DESC]){ id title{english romaji userPreferred} format episodes startDate{year} } } }';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(ANILIST_GQL, {
      method: 'POST',
      headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: gql, variables: { search: query } }),
      signal: ctrl.signal,
    });
    const text = await boundedFetchText(res)
    if (res.status !== 200) return [];
    const json = JSON.parse(text);
    return json?.data?.Page?.media || [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function scoreAniList(nameNorm, m) {
  let best = 0;
  for (const t of [m.title?.english, m.title?.romaji, m.title?.userPreferred]) {
    const tn = normTok(t);
    if (!tn) continue;
    if (tn === nameNorm) best = Math.max(best, 100);
    else if (tn.includes(nameNorm) || nameNorm.includes(tn)) {
      best = Math.max(best, (Math.min(tn.length, nameNorm.length) / Math.max(tn.length, nameNorm.length)) * 90);
    }
  }
  return best;
}

// Season-aware resolve (vidy.cjs's measured pattern): TMDB S≥2 maps to the
// AniList SEQUEL entry, never S1 of the base show.
async function resolveAniList(name, wantMovie, season) {
  const nameNorm = normTok(name);
  if (!nameNorm) return null;
  const sn = Number(season) || 1;
  const key = `${nameNorm}|${wantMovie ? 'm' : 's'}|${sn}`;
  const hit = anilistCache.get(key);
  if (hit && Date.now() - hit.ts < 30 * 60 * 1000) return hit.media;
  const allowed = wantMovie ? ANILIST_FORMATS_MOVIE : ANILIST_FORMATS_SERIES;
  const mark = sn > 1 ? new RegExp(`(?:season|s|part|cour)\\s*${sn}\\b`, 'i') : null;
  let media = null;
  try {
    const attempts = sn > 1 ? [`${name} season ${sn}`, name] : [name];
    for (const q of attempts) {
      const rows = await anilistSearch(q, 8000);
      let bestScore = 0;
      for (const m of rows) {
        if (!allowed.has(String(m.format || ''))) continue;
        let s = scoreAniList(nameNorm, m);
        if (mark) {
          const tn = normTok([m.title?.english, m.title?.romaji, m.title?.userPreferred].filter(Boolean).join(' '));
          if (mark.test(tn)) s = Math.max(s, 96);
        }
        if (s > bestScore) { bestScore = s; media = m; }
      }
      if (media && bestScore >= 75) break;
      media = null;
    }
  } catch { /* honest skip */ }
  anilistCache.set(key, { media, ts: Date.now() });
  if (anilistCache.size > 300) anilistCache.clear();
  return media;
}

// Wrong-show guard: the relay derives its mint title from the AniList entry
// itself — accept only if it shares a real token with the requested name or
// the mapped entry's own titles (a relay-side remap must never reach a card).
function mintTitleMatches(mintTitle, name, media) {
  const mint = normTok(mintTitle).split(' ').filter((w) => w.length >= 3);
  if (!mint.length) return false;
  const ref = new Set();
  for (const t of [name, media?.title?.english, media?.title?.romaji, media?.title?.userPreferred]) {
    for (const w of normTok(t).split(' ')) if (w.length >= 3) ref.add(w);
  }
  const mintJoined = mint.join(' ');
  for (const w of mint) if (ref.has(w)) return true;
  for (const r of ref) if (mintJoined.includes(r) || r.includes(mintJoined)) return true;
  return false;
}

// ─── leg 6: TOKYO KYOTO — AniList-keyed relay minted directly (Task 312) ────
// Minting is DC-verified (title-correct, kind:hls). The payload URL is
// payload-existence class (nesterov doctrine): DC egress gets the hm-decoy
// splash at every measured shape (bare /?payload= → 302 youtube decoy;
// /cdn-m3u8 + atlantic.st Referer → 200 m3u8 but the tree is the decoy
// splash — the /proxy placeholder guard 502s it). Cards ship the RAW mint
// URL direct (the shape cinecat's own site serves browsers) and the
// player's device-class IP resolves the real tree. Never /proxy-wrap these
// from server egress and never probe them server-side.
const KYOTO_PLAY_HEADERS = {};
function kyotoPlayUrl(mintUrl) {
  return String(mintUrl || '');
}
async function legTokyoKyoto(name, mediaType, season, episode, log) {
  if (!name) return [];
  const wantMovie = mediaType === 'movie';
  const media = await resolveAniList(name, wantMovie, season);
  if (!media || !media.id) {
    log('tokyo-kyoto: no anilist match — honest skip');
    return [];
  }
  const mints = await Promise.allSettled(['sub', 'dub'].map(async (lang) => {
    const qs = new URLSearchParams({ anilistId: String(media.id), episode: String(episode || 1), lang });
    const r = await jfetch(`${KYOTO_BASE}?${qs.toString()}`);
    if (!r.ok || !r.json || !r.json.url) throw new Error(`HTTP ${r.status}${r.json?.error ? ' ' + r.json.error : ''}`);
    return { lang, json: r.json };
  }));
  const cards = [];
  for (const m of mints) {
    if (m.status !== 'fulfilled') {
      log(`tokyo-kyoto mint failed: ${String(m.reason?.message || m.reason).slice(0, 60)}`);
      continue;
    }
    const { lang, json } = m.value;
    // Decoy-mint early drop (Task 312 fix2, measured on Render egress): the
    // relay answers flagged DC IPs with a 93-byte mint — no title/audioLang/
    // expiresAt, url = atlantic.st/edge-<hex>/hm-decoy (title-agnostic fake).
    // The wrong-show guard below already rejects these; this makes the verdict
    // explicit and keeps decoy URLs from ever reaching a card.
    if (/hm-decoy|atlantic\.st\/edge-[0-9a-f]{6,}/i.test(String(json.url || ''))) {
      log(`tokyo-kyoto: decoy mint (${lang}) — dropped`);
      continue;
    }
    if (!json.title) {
      log(`tokyo-kyoto: titleless mint (${lang}, decoy class) — dropped`);
      continue;
    }
    if (!mintTitleMatches(json.title, name, media)) {
      log(`tokyo-kyoto: mint title mismatch ("${String(json.title).slice(0, 50)}") — dropped`);
      continue;
    }
    const subs = (json.subtitles || [])
      .filter((s) => s && s.url && String(s.url).startsWith('http'))
      .map((s) => ({ lang: vdrkLang(s.label || s.lang), url: String(s.url) }))
      .filter((s) => s.lang);
    cards.push({
      url: kyotoPlayUrl(json.url),
      quality: 'Auto (HLS)',
      server: lang === 'dub' ? 'Tokyo Kyoto DUB' : 'Tokyo Kyoto SUB',
      headers: { ...KYOTO_PLAY_HEADERS },
      subtitles: subs,
    });
  }
  return cards;
}

// whole-leg deadline — never extends the wave past the overall budget
function withLegTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tokyo-kyoto budget')), ms))]);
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

async function legFebbox(imdbId, mediaType, season, episode, febboxCands, log) {
  if (!imdbId) return [];
  const path = mediaType === 'tv'
    ? `/tv/${imdbId}/season/${season || 1}/episode/${episode || 1}`
    : `/m/${imdbId}`;
  // Task 350: dual-rung failover — walk the candidates (per-user config rung
  // + FEBBOX_* env rung, memo-ordered) until one PRODUCES cards; the measured
  // dead-token shape here is a silent empty, so content is the discriminator.
  for (const cand of febboxCands || []) {
    const headers = {};
    if (cand.token) headers['ui-token'] = cand.token;
    const r = await jfetch(`${FEB_BASE}${path}`, { headers });
    if (!r.ok || !r.json) {
      log(`febbox ${path.split('?')[0]} → HTTP ${r.status} (rung ${cand.rung})`);
      continue;
    }
    if (r.json.error) {
      log(`febbox error (rung ${cand.rung}): ${String(r.json.error).slice(0, 80)}`);
      continue;
    }
    if (!r.json.streams || typeof r.json.streams !== 'object') {
      log('febbox: no streams map');
      continue;
    }
    const cards = febboxQualityCards(r.json.streams);
    if (cards.length) {
      markFebboxTokenGood(cand.token);
      return cards;
    }
    markFebboxTokenEmpty(cand.token);
  }
  return [];
}

// ─── leg 2b: FEM — the SuperStream module API (Task 316) ─────────────────
// febbox.andresdev.org is DNS-dead (ENOTFOUND, measured 2026-10-23 — cinecat's
// public proxy host is gone), which silently amputated the whole febbox 4K-HDR
// class from cinecat. The SAME capacity lives behind the Fem API gateway
// (fembox.aether.cx — alive) + the SuperStream app API the febbox apps use,
// identical to the Aether source's module leg (Aether.js ssSend). Token-gated:
// the febbox ui token the addon already asks for (per-user febbox_ui_token or
// FEBBOX_COOKIES) rides as uid; without it the leg honest-skips (same contract
// as Aether). Crypto constants byte-identical to Aether.js (ShowBox app class).
const CryptoJS = require('crypto-js');
const SS_IV = atob('d0VpcGhUbiE=');
const SS_KEY = atob('MTIzZDZjZWRmNjI2ZHk1NDIzM2FhMXc2');
const SS_APP_KEY = atob('bW92aWVib3g=');
const SS_APP_ID = atob('Y29tLnRkby5zaG93Ym94');
const SS_MODULE_URLS = [
  'https://showbox.shegu.net/api/api_client/index/',
  'https://mbpapi.shegu.net/api/api_client/index/',
];
const FEM_BASE = 'https://fembox.aether.cx';
function ssEncrypt(str) {
  return CryptoJS.TripleDES.encrypt(str, CryptoJS.enc.Utf8.parse(SS_KEY), {
    iv: CryptoJS.enc.Utf8.parse(SS_IV),
  }).toString();
}
const ssMd5 = (s) => CryptoJS.MD5(s).toString();
const ssRandomId = () => [...Array(32)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

async function ssSend(data, uid, apiIdx = 0) {
  // Task 318: HOST FALLBACK — the old single-host call pinned showbox.shegu.net
  // (apiIdx 0), which CF-challenges from DC egresses (Render + sandbox measured
  // 403 HTML), so the whole module leg answered "non-JSON" forever while
  // mbpapi.shegu.net (apiIdx 1) answered JSON on the same egresses. Walk the
  // list: a non-JSON (CF-challenge/HTML/DNS) response moves to the next host;
  // the first JSON answer WINS (its code is the leg's honest verdict).
  let last = null;
  for (let i = apiIdx; i < SS_MODULE_URLS.length; i++) {
    const payload = {
      childmode: '0', app_version: '11.5', appid: SS_APP_ID, lang: 'en',
      expired_date: `${Math.floor(Date.now() / 1e3 + 3600 * 12)}`,
      platform: 'android', channel: 'Website', uid: uid || '',
      ...data,
    };
    const encryptedData = ssEncrypt(JSON.stringify(payload));
    const verify = ssMd5(ssMd5(SS_APP_KEY) + SS_KEY + encryptedData);
    const body = JSON.stringify({ app_key: ssMd5(SS_APP_KEY), verify, encrypt_data: encryptedData });
    const form = new URLSearchParams();
    form.append('data', Buffer.from(body).toString('base64'));
    form.append('appid', '27');
    form.append('platform', 'android');
    form.append('version', '129');
    form.append('medium', 'Website');
    form.append('token', ssRandomId());
    let res;
    try {
      res = await fetch(SS_MODULE_URLS[i], {
        method: 'POST',
        headers: { Platform: 'android', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'okhttp/3.2.0' },
        body: form.toString(),
        signal: AbortSignal.timeout(9000),
      });
      const text = await boundedFetchText(res)
      try { const j = JSON.parse(text); return { status: res.status, ...j }; } catch { last = { status: res.status, parseError: String(text || '').slice(0, 100) }; }
    } catch (e) {
      last = { status: 0, error: e?.message || String(e) };
    }
    // non-JSON / transport error → next host
  }
  return last;
}

async function legFem(tmdbId, mediaType, season, episode, febboxCands, log, reqTitle) {
  if (!febboxCands || !febboxCands.length) {
    log('fem: no febbox token (per-user febbox_ui_token / FEBBOX_COOKIES) — honest skip');
    return [];
  }
  // Task 319 GUARD: the mapping title is the trust oracle for every
  // fem-sourced card/sub. The same numeric TMDB id can be BOTH a TV show and
  // a movie (measured: tmdb 1396 = "Breaking Bad" on /info/tv, "Mirror" 1975
  // on /info/movie), and the upstream mapping can drift — a type-confused or
  // drifted mapping serves the WRONG TITLE's files under this request. Verify
  // the /info title against the requested title (word-exact ≥2 or ≥3-char
  // containment — short-word titles like "It"/"Up" must not honest-skip)
  // before ANY fem content ships; otherwise honest zero.
  let ssid = null;
  let oracleTitle = '';
  try {
    const info = await jfetch(`${FEM_BASE}/info/${mediaType === 'tv' ? 'tv' : 'movie'}/${tmdbId}`);
    if (info.ok && info.json?.superstream?.id) {
      ssid = info.json.superstream.id;
      oracleTitle = String(info.json.superstream.title ?? '');
    }
  } catch { /* oracle fetch failed → unverified below */ }
  // short-word class ("It"/"Up"/"Us"): mintTitleMatches filters <3-char words,
  // so an exact ≥2-char word match is accepted here as well (word-EXACT only —
  // no substring at this length: "us" ⊄ "house").
  const shortTitleOk = (() => {
    const tok = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const up = tok(oracleTitle);
    const req = tok(reqTitle || '');
    if (!up.length || !req.length) return false;
    const rs = new Set(req);
    return up.some((w) => w.length >= 2 && rs.has(w));
  })();
  if (!ssid || (!mintTitleMatches(oracleTitle, reqTitle || '', null) && !shortTitleOk)) {
    log(`fem: mapping ${ssid ? `"${oracleTitle}" is NOT "${reqTitle}"` : 'unavailable for this title'} — corrupt/unverified mapping, fem legs skipped`);
    return [];
  }
  // Task 319: the fem gateway mints sources DIRECTLY from the TMDB id —
  // measured live: {sources:[{url,quality,size}],subtitles:[{url,lang}]} with
  // uid-signed v4 HLS tiers + ORG mp4 (KEY8 embeds the token's uid; the shegu
  // gate flaps between 206 and 403 for the same sign class — fix2 attaches the
  // session cookie to every card). TV route = SLASH shape (/tv/:id/:s/:e,
  // measured 200 contract; the docs' dash shape 404s). Tried FIRST since the
  // module API below has answered the upstream "upgrade the app" wall since
  // 2026-10-21; that wall's rung stays as the fallback (rule 21). The gateway
  // flaps between live and {sources:[],subtitles:[]} windows (measured) — an
  // empty window falls through to the module rung, never fakes a card.
  const femCard = (url, label) => {
    const isHls = /\.m3u8(\?|$)/i.test(String(url));
    let quality;
    if (/^(4k_hdr|4k|2160)$/i.test(label)) quality = /hdr/i.test(label) ? '4K HDR' : '4K';
    else if (/^\d{3,4}$/.test(label)) quality = `${label}p`;
    else if (/^org/i.test(label)) quality = 'Original';
    else quality = isHls ? 'Auto (HLS)' : (label || 'Auto');
    // Task 319 fix2: the shegu gate FLAPS (same signs answered 206 cookie-less
    // at 23:0xZ and 403 across every transport at 00:0xZ from the same egress)
    // — Aether's transport contract applies: the session cookie rides EVERY
    // shegu card (requestHeaders → behaviorHints.proxyHeaders) so the player's
    // request always carries the session; harmless when the gate is open.
    // Task 350: the cookie is the WINNING rung's token (the rung whose fem
    // answer produced these cards), not a fixed ladder pick.
    return {
      url: String(url),
      quality,
      server: 'FEB',
      // Task 390 (febbox-cookie-transport-unbound): the session cookie is
      // host-bound — an off-family card URL ships UA-only (the card degrades
      // honestly at the cookie gate instead of leaking the credential).
      headers: { 'User-Agent': UA, ...(winnerTok && febboxCookieAllowedHost(new URL(url).hostname) ? { Cookie: `ui=${winnerTok}` } : {}) },
      subtitles: [],
    };
  };
  // Task 350: the rung whose gateway answer produced the cards supplies the
  // ship cookie; the module rung below can flip it when the gateway answers
  // empty on every rung and the module API wins with the other token.
  let winnerTok = febboxCands[0]?.token || '';
  const gwPath = mediaType === 'tv' ? `/tv/${tmdbId}/${season || 1}/${episode || 1}` : `/movie/${tmdbId}`;
  // Task 350: gateway rung walks the candidates — the first token whose
  // /sources list comes back non-empty wins (and supplies the ship cookie);
  // a dead token answers 200 {sources:[],subtitles:[]} silently (measured),
  // so content is the only honest discriminator. The memo keeps repeat
  // resolves single-dial (the working rung leads).
  try {
    for (const cand of febboxCands) {
      const gw = await jfetch(`${FEM_BASE}${gwPath}?ui=${encodeURIComponent(cand.token)}`);
      if (gw.ok && gw.json && Array.isArray(gw.json.sources) && gw.json.sources.length) {
        markFebboxTokenGood(cand.token);
        winnerTok = cand.token;
        const cards = [];
        for (const s of gw.json.sources) {
          if (!s?.url || !String(s.url).startsWith('http')) continue;
          cards.push(femCard(s.url, String(s.quality || '')));
        }
        // gateway subtitles ride the FEB server group ({lang,url} merged with
        // vdrk at ship — same tolerant key chain Aether reads: lang|language|lang_code)
        let subs = [];
        if (Array.isArray(gw.json.subtitles) && gw.json.subtitles.length) {
          const seen = new Set();
          for (const s of gw.json.subtitles) {
            const rawUrl = s?.url || s?.file_path || s?.link;
            const rawLang = s?.lang || s?.language || s?.lang_code || s?.label;
            if (!rawUrl || !rawLang) continue;
            const lang = vdrkLang(String(rawLang));
            if (!lang || seen.has(lang)) continue;
            seen.add(lang);
            subs.push({ lang, url: String(rawUrl) });
            if (subs.length >= 16) break;
          }
        }
        for (const c of cards) c.subtitles = subs;
        log(`fem gateway: ${gw.json.sources.length} tiers → ${cards.length} cards${subs.length ? ` + ${subs.length} subs` : ''} (rung ${cand.rung})`);
        if (cards.length) return cards;
        break; // sources listed but every URL failed the http check — don't re-dial the other rung for the same body
      }
      markFebboxTokenEmpty(cand.token);
      if (gw.ok) log(`fem gateway: window closed on rung ${cand.rung} (${gw.json ? `${(gw.json.sources || []).length} tiers` : 'shape'}) — next rung/module`);
      else log(`fem gateway → HTTP ${gw.status} (rung ${cand.rung}) — next rung/module`);
    }
  } catch (e) {
    log(`fem gateway failed: ${e?.message || e} — module rung`);
  }
  // module rung anchor = the same verified mapping fetched above; Task 350:
  // the module rung walks the candidates too — the first token whose
  // downloadurl_v3 list comes back non-empty wins (and flips the ship cookie
  // to ITS token for these cards).
  let mod = null;
  for (const cand of febboxCands) {
    mod = mediaType === 'tv'
      ? await ssSend({ module: 'TV_downloadurl_v3', tid: ssid, season: season || 1, episode: episode || 1, oss: '1', group: '' }, cand.token)
      : await ssSend({ module: 'Movie_downloadurl_v3', mid: ssid, oss: '1', group: '' }, cand.token);
    if (mod?.code === 1 && Array.isArray(mod.data?.list) && mod.data.list.length) {
      markFebboxTokenGood(cand.token);
      winnerTok = cand.token;
      break;
    }
    markFebboxTokenEmpty(cand.token);
  }
  if (mod?.code !== 1 || !Array.isArray(mod.data?.list)) {
    log(`fem module API: ${mod?.code === 0 ? String(mod.msg || '').slice(0, 60) : `code=${mod?.code}`}${mod?.parseError ? ' (non-JSON)' : ''} on every rung`);
    return [];
  }
  const cards = [];
  for (const q of mod.data.list) {
    if (!q?.path || !String(q.path).startsWith('http')) continue;
    cards.push(femCard(String(q.path), String(q.real_quality || q.quality || '')));
  }
  log(`fem module API: ${mod.data.list.length} qualities → ${cards.length} cards`);
  return cards;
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
  const playlist = r.json.playlist || r.json.url || r.json.stream;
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
  // Task 350: dual-rung failover candidates — the caller (Cinecat.js) passes
  // the shared resolver's list (per-user config rung + FEBBOX_* env rung,
  // memo-ordered); the legacy extra.uiToken string stays supported as the
  // single-candidate fallback so older callers keep their exact behavior.
  const febboxCands = Array.isArray(extra.febboxCands) && extra.febboxCands.length
    ? extra.febboxCands
    : (uiToken ? [{ rung: 'legacy', token: String(uiToken).replace(/^ui=/, '') }] : []);
  const type = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';

  const jobs = [];
  // zcdn + lumen + febbox(FEB→FEM cascade) + ENGINE (Task 311: 9 named sources
  // wave) + subs. Task 316: FEB's andresdev proxy is DNS-dead, so the febbox
  // slot now cascades — the old proxy first (4ms DNS fail, auto-recovers if
  // the host returns), then the token-gated Fem module API (Aether-class
  // SuperStream capacity).
  jobs.push(legZcdn(tmdbId, type, season, episode, log).catch((e) => { log(`zcdn threw: ${e?.message || e}`); return []; }));
  jobs.push(legLumen(tmdbId, type, season, episode, log).catch((e) => { log(`lumen threw: ${e?.message || e}`); return []; }));
  jobs.push((async () => {
    const feb = await legFebbox(imdbId, type, season, episode, febboxCands, log).catch((e) => { log(`febbox threw: ${e?.message || e}`); return []; });
    if (feb.length) return feb;
    return legFem(tmdbId, type, season, episode, febboxCands, log, extra.name || extra.title || '').catch((e) => { log(`fem threw: ${e?.message || e}`); return []; });
  })());
  jobs.push(legEngine({ tmdbId, mediaType: type, season, episode, imdbId, log }));
  // Task 312: Tokyo kyoto relay — anime only (AniList-keyed); mint works from
  // every egress measured, payload fetch is device-IP-class (payload-existence
  // cards, probe-exempt like nesterov's).
  // Task 314 (flappy-round class): leg deadline 18s → 24s, clipped against the
  // env-tunable OVERALL_BUDGET_MS — under 0.1-CPU contention the AniList
  // search + mint stretch 3-10x (prod-measured merged rounds cut at 36-40s
  // with the anime leg empty). The gate itself may arrive as a PROMISE
  // (extra.isAnimePromise — Cinecat.js kicks TMDB detection in parallel with
  // this wave instead of burning ≤8s of the per-source race as a sequential
  // prelude), so the anime check moved INSIDE the job.
  // Task 320: default 24s → 30s (env wins; render.yaml arms 30000) — the
  // AniList search + mint + 2 relay fetches measured up to 28s under
  // contention; the clip stays bounded by the overall budget minus 6s.
  const TOKYO_LEG_MS = Math.min(Math.max(18000, parseInt(process.env.CINECAT_TOKYO_LEG_MS, 10) || 30000),
    Math.max(12000, OVERALL_BUDGET_MS - 6000));
  jobs.push((async () => {
    let anime = false;
    try { anime = Boolean(extra.isAnimePromise ? await extra.isAnimePromise : extra.isAnime); } catch { anime = false; }
    if (!anime) return [];
    return withLegTimeout(
      legTokyoKyoto(extra.name || extra.title || '', type, season, episode, log)
        .catch((e) => { log(`tokyo-kyoto threw: ${e?.message || e}`); return []; }),
      TOKYO_LEG_MS,
    );
  })().catch(() => []));
  const subsJob = legVdrkSubs(imdbId, type, season, episode, log).catch(() => []);
  // xprime fan-out — one wave, allSettled
  const xprimeJobs = XPRIME_SERVERS.map((srv) =>
    legXprimeServer(srv, tmdbId, imdbId, type, season, episode, log).catch(() => []));

  const [[zcdn, lumen, febbox, engineCards, tokyoCards], vdrkSubs, xprimeSettled] = await Promise.all([
    Promise.all(jobs),
    subsJob,
    Promise.allSettled(xprimeJobs),
  ]);

  const vdrk = vdrkSubs || [];

  const cards = [];
  for (const group of [...zcdn, ...lumen, ...febbox, ...(engineCards || []), ...(tokyoCards || [])]) cards.push(group);
  let xprimeHits = 0;
  for (const res of xprimeSettled) {
    if (res.status === 'fulfilled' && Array.isArray(res.value) && res.value.length) {
      cards.push(...res.value);
      xprimeHits++;
    }
  }

  // Task 316 ship-time probe for the legs the engine's own probe doesn't
  // cover (Lumen's new workers.dev stream shape + FEM module paths): a card
  // that cannot answer with a playlist/video shape from THIS egress is dead
  // upstream — drop it honestly instead of shipping a dead card (fail-honest
  // doctrine; auto-recovers when the upstream heals). AFTER assembly + dedupe
  // so the probe budget only spends on distinct URLs.
  // r14 wave-2 (R14-09, confirmed: cinecat probe-Cookie exfil): this probe
  // dialed the card URL with the card's FULL header set — FEM cards ship
  // `Cookie: ui=<febbox token>` (Task 319 fix2 session contract), so every
  // liveness probe relayed the owner's credential to whatever host the card
  // names (beyond the fem gateway that actually authenticates it). Three
  // closures, delivery-preserving:
  //   1. CREDENTIAL STRIP — the probe sends only transport-safe headers
  //      (UA/Referer/Origin/Accept/Range); Cookie/Authorization/token-shaped
  //      headers never leave for a probe. Lumen cards (cookie-less headers)
  //      dial byte-identically to before.
  //   2. AUTH-403 FAIL-OPEN (FEM only) — with the cookie stripped, a
  //      gate-closed flap window answers 403 (the measured Task-319 fix2
  //      flap class); that verdict says nothing about liveness for a player
  //      who DOES carry the session, so FEM 403s keep the card instead of
  //      dropping it. Lumen 403s keep the historical drop (no cookie class
  //      there — no truth change).
  //   3. EGRESS + BOUND — the probe rides guardedProbeFetch (entry name
  //      policy; refusal → card dropped, the never-playable class) and the
  //      body read is bounded (boundedProbeText 64KB — was an unbounded
  //      r.text() that materialized whole 200 MP4/TS bodies before the ct
  //      check could run).
  const __gp = require('../utils/guardedProbe.cjs');
  const PROBE_MS = 4500;
  const PROBE_SAFE_HEADER_RE = /^(user-agent|referer|origin|accept|accept-language|range)$/i;
  const probeOk = async (c) => {
    try { __gp.assertPublicProbeEntry(c.url); } catch { return false; }
    try {
      const safeHeaders = {};
      for (const [k, v] of Object.entries(c.headers || {})) {
        if (PROBE_SAFE_HEADER_RE.test(String(k)) && typeof v === 'string' && v.length <= 512) safeHeaders[k] = v;
      }
      const r = await __gp.guardedProbeFetch(c.url, {
        headers: { 'User-Agent': UA, ...safeHeaders },
        signal: AbortSignal.timeout(PROBE_MS),
      });
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      if (r.status === 206) return true;
      if (r.status === 403 && c.server === 'FEB') return true; // R14-09 fail-open: auth flap ≠ dead for the cookie-carrying player
      const head = await __gp.boundedProbeText(r, 64 * 1024);
      if (head === null) return false;
      if (head.includes('#EXTM3U')) return true;
      if (ct.includes('video/') || ct.includes('mpegurl') || ct.includes('octet-stream')) return true;
      return false;
    } catch { return false; }
  };
  const probeTargets = [];
  {
    const seenProbe = new Set();
    for (const c of cards) {
      if (c.server !== 'Lumen' && c.server !== 'FEB') continue;
      const k = String(c.url).split('?')[0];
      if (seenProbe.has(k)) continue;
      seenProbe.add(k);
      probeTargets.push(c);
    }
  }
  if (probeTargets.length) {
    const verdicts = await Promise.all(probeTargets.map(async (c) => ({ c, ok: await probeOk(c) })));
    const dead = verdicts.filter((v) => !v.ok);
    if (dead.length) {
      const deadSet = new Set(dead.map((v) => v.c));
      for (let i = cards.length - 1; i >= 0; i--) if (deadSet.has(cards[i])) cards.splice(i, 1);
      log(`ship-probe: ${dead.length} Lumen/FEB card(s) dead upstream — dropped (${verdicts.length - dead.length} passed)`);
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
      `(zcdn=${zcdn.length} lumen=${lumen.length} febbox=${febbox.length} engine=${(engineCards || []).length} tokyo=${(tokyoCards || []).length} xprimeServers=${xprimeHits} subs=${vdrk.length})`);
  return deduped;
}

module.exports = { getStreams, _internals: { febboxQualityCards, vdrkLang, mergeSubs, legZcdn, legFebbox, legFem, ssSend, legXprimeServer, legLumen, legVdrkSubs, legTokyoKyoto, resolveAniList, mintTitleMatches, kyotoPlayUrl } };
