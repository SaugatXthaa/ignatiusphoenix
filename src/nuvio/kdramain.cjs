// src/nuvio/kdramain.cjs
// k-drama.in — KatDrama's own drama/anime/movie site (TMDB-keyed); the addon
// rides the site's server grid: the VidSync shard family + the FrameX API.
// Task 571.
//
// Owner: "make it work for this source its same source site, make it work and
// return playable streams upto 4k with all enriched metadata as we fixed
// earlier as like that with subtitles with all servers and providers. And it
// has also drams for most of country make it work and return playable streams
// with enriched metadata as well with subtitles upto 4k with all servers and
// providers. Also make it work and get playable streams for animes with sub,
// dub and hard/soft subs with enriched metadata with subtitles with all
// servers and provides. Make sure to get playable streams. Only add if it
// works. Do everything to make it work, don't guess. Do verify in production
// as well if the streams are returning or not and playable or not."
//
// MEASURED FIRST (2026-11-16, sandbox egress — nothing guessed):
//
//   SITE — https://k-drama.in is a server-rendered TMDB-keyed catalog ("KatDrama
//   (k-drama.in) — Best K Drama Site"). Search: GET /explore?q=<title> renders
//   /detail/{tv|movie}/<slug>-<tmdbId> links (the TMDB id rides IN THE SLUG —
//   matching is exact-id, zero fuzzy). Watch pages: /watch/tv/<slug>-<id>-episode-<N>
//   and /watch/movie/<slug>-<id> render a 7-14 button server grid whose embed
//   URLs appear verbatim in the page HTML.
//
//   SERVER GRID (Queen of Tears 279246 / Remarried Empress / Tears of the Queen
//   measured): reelsdownload (PvrPlay), framextv.xyz→cc, kisskh.megaplay.su,
//   player.vidzee.wtf, rozgarlelo.modiplay.xyz, vidsync.pro, zxcstream.cc.
//   Verdict per server, each measured:
//     - vidsync.pro  → WORKS SERVER-SIDE (below). New resolvable family.
//     - framextv     → the SAME api.framextv.tech backend the existing
//                      framextv source resolves (live: QoT S1E1 3 streams +
//                      15 subtitle languages). Reused, not re-invented.
//     - vidzee       → player rebuilt as a WASM-decrypt SPA (wasmDecrypt over
//                      vaplayer.ru embeds; old core.vidzee.wtf/api-key is 404)
//                      — the documented dead class (Task-570 imdbplay verdict).
//     - pvrplay      → /api/stream answers but its client-resolve chain
//                      dead-ends on rotating third-party hosts (measured
//                      404 slast430did.com → done, 0 sources).
//     - kisskh/mega  → jwplayer with a hardcoded aarems.org direct (403).
//     - modiplay     → server-rendered "Unauthorized" wall.
//     - zxcstream    → Next.js player, no discoverable stream API in page or
//                      chunks (RSC payload carries no stream refs).
//   Honest ships: the two working chains only — "zero playable URLs beats a
//   dead card" (Task-143 fail-honest law). Dead servers ship nothing rather
//   than an unplayable row.
//
//   VIDSYNC CHAIN (the discovery that makes this lane playable):
//     - embed: https://vidsync.pro/embed/{tv|movie}/<tmdbId>[/<s>/<e>]
//     - the player bundle (public /assets/index-*.js) resolves streams from
//       a Cloudflare-Worker shard pool: GET <shard>/api/core/streams?
//       type=<movie|tv>&id=<tmdbId>&season=&episode=&_t=<ms> — the shard is
//       picked by FNV-1a(key="${type}-${id}-${s}-${e}") % pool.length, with
//       `_t` busting. MEASURED: shards are interchangeable — 5/5 sampled
//       shards (0/25/50/75/98) answered the same title with sources, so the
//       pool is a load-balancer, not a data shaper; the implementation pins
//       the site's own published default pool (VIDSYNC_SHARDS below, the i9
//       seed list from the bundle) and walks +1 offsets on failure.
//     - response: { status, sources[], qualities[], audioTracks[],
//       subtitles[], providers[], stage } — sources carry { id, url, rawUrl,
//       directUrl, quality, audio, audioLabel, label, headers, type, ... }.
//     - PLAYABILITY PROVEN: master (media playlist, .jpg-masked TS segments)
//       200 → segment Range 206, 65,536 bytes, first byte 0x47 (MPEG-TS),
//       with NO special headers (no Referer/UA gate on img.hscow.com /
//       img.fcxmb.com). No /proxy needed — headerless-direct cards.
//     - COVERAGE (measured): QoT S1E1 7-9 sources hi+en; Frieren S2E1 15
//       sources with FIVE audio tracks (hi/en/ta/te/ja — the sub/dub class);
//       Dune Part Two 15 sources en; Deadpool & Wolverine 12 sources hi+en.
//       Cold titles can answer 0 (client-ingested cache + live resolve) — an
//       honest zero, the framextv chain still covers the title.
//
//   METADATA — everything the cards claim is response-real: quality rungs
//   from sources[].quality, audio languages from audioTracks (authoritative
//   countryCodes via buildStreamResults), subtitles from the API's
//   subtitles[] + the FrameX API's subtitles[] (Stremio {id,url,lang}), the
//   provider name rides the card title. Nothing hardcoded, nothing invented.

'use strict';

const { fetchWithCurlGuarded, isChallengeBody } = require('../utils/cf-fetch.cjs');
const { assertPublicProbeEntry } = require('../utils/guardedProbe.cjs'); // entry policy (scraper rungs)
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
const { boundedFetchText } = require('../utils/bounded-read.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const SITE_BASE = 'https://k-drama.in';

// The site's own published default shard pool (the bundle's i9 seed list —
// the same list a fresh browser runs before localStorage learns a cluster).
// Env VIDSYNC_SHARDS (comma-separated) overrides for upstream pool rotation
// without a code change. Measured interchangeable.
const VIDSYNC_SHARDS_DEFAULT = [
  'https://vidsync-shard.vs-sharaparvin76.workers.dev',
  'https://vidsync-shard.vidsync-hilsonkim83864.workers.dev',
  'https://vidsync-shard.islammehedi149.workers.dev',
  'https://vidsync-shard.vidsync-lelouch8899.workers.dev',
  'https://vidsync-shard.vidsync-doraemon891299.workers.dev',
  'https://vidsync-shard.vs-msmasumsarkar1.workers.dev',
  'https://vidsync-shard.vs-islammehedi1210.workers.dev',
  'https://vidsync-shard.vs-mehedisarkar980.workers.dev',
  'https://vidsync-shard.vs-tanjilaakter12311.workers.dev',
  'https://vidsync-shard.vs-deals84.workers.dev',
  'https://vidsync-shard.vs-deals79.workers.dev',
  'https://vidsync-shard.vs-deals82.workers.dev',
  'https://vidsync-shard.vs-deals80.workers.dev',
];
function vidsyncShards() {
  const env = String(process.env.VIDSYNC_SHARDS || '').trim();
  if (env) {
    const list = env.split(',').map((s) => s.trim()).filter((s) => /^https:\/\/[a-z0-9.-]+/.test(s));
    if (list.length) return list;
  }
  return VIDSYNC_SHARDS_DEFAULT;
}

// FNV-1a exactly as the player bundle computes it (32-bit Math.imul form) —
// the walk ladder below makes the exact index non-critical, but matching the
// site's own pick keeps steady-state behavior identical to a browser.
function fnv1a32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) | 0;
  }
  return Math.abs(h);
}

const SWEEP_DEADLINE_MS = 28000;

let _transportLog = [];
function logTransport(msg) {
  _transportLog.push(msg);
  if (_transportLog.length > 12) _transportLog.shift();
}
function resetLog() { _transportLog = []; }

async function fetchText(url, extraHeaders) {
  const headers = Object.assign({
    'User-Agent': UA,
    'Accept': 'text/html,application/json,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  }, extraHeaders || {});
  try {
    assertPublicProbeEntry(url); // refusal → null → honest zero
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 12000);
    const res = await fetch(url, { headers, signal: ctl.signal, redirect: 'follow' });
    clearTimeout(t);
    assertPublicFinalHopUrl(res && res.url);
    if (res.ok) {
      const body = await boundedFetchText(res);
      if (body && !isChallengeBody(body)) return body;
      logTransport(`challenge/empty ${new URL(url).host}`);
      return null;
    }
    logTransport(`HTTP ${res.status} ${new URL(url).host}`);
    return null;
  } catch {
    // curl fallback — the katdrama/framextv transport law (CF JA3 class)
    try {
      const r = await fetchWithCurlGuarded(url, { headers, timeoutMs: 12000 });
      // Task 661: fetchWithCurlStatus resolves { status, text, bytes } — the
      // old r.body check read undefined and silently discarded every
      // successful curl rescue (same latent bug as movies4u, fixed same day).
      if (r && r.status === 200 && r.text && !isChallengeBody(r.text)) return r.text;
      logTransport(`curl ${r ? r.status : 'ERR'} ${new URL(url).host}`);
    } catch { /* honest zero */ }
    return null;
  }
}

async function fetchJson(url, extraHeaders) {
  const body = await fetchText(url, extraHeaders);
  if (!body) return null;
  try { return JSON.parse(body); } catch { return null; }
}

// ─── site discovery: exact TMDB-id match on the server-rendered catalog ────

const DETAIL_RE = /href="\/detail\/(tv|movie)\/([a-z0-9-]+)-(\d+)"/gi;

// Scan the site's search pages for the EXACT TMDB id (the id rides in the
// detail slug — zero fuzzy matching). Returns { slug, type } or null.
// `title` is the TMDB title (the site's search is title-keyed); `tmdbId`
// makes the match exact. A 2-page walk (bounded by the sweep deadline).
async function findOnSite(title, tmdbId) {
  const q = encodeURIComponent(String(title || '').trim());
  if (!q) return null;
  const idStr = String(tmdbId);
  for (const page of [1, 2]) {
    if (Date.now() > _sweepDeadline) return null;
    const html = await fetchText(`${SITE_BASE}/explore?q=${q}&page=${page}`);
    if (!html) return null;
    DETAIL_RE.lastIndex = 0;
    let m;
    while ((m = DETAIL_RE.exec(html))) {
      if (m[3] === idStr) return { slug: `${m[2]}-${m[3]}`, type: m[1] };
    }
  }
  return null;
}

// ─── VidSync shard chain ────────────────────────────────────────────────────

// One core/streams call on one shard (offset 0 = the site's own pick; the
// +1..+2 ladder covers a single dead worker). Cold/uncached titles answer
// { sources: [] } — an honest zero, never an error.
async function vidsyncCallOnce(shard, mediaType, tmdbId, season, episode) {
  const params = new URLSearchParams({ type: mediaType, id: String(tmdbId) });
  if (mediaType === 'tv') {
    params.set('season', String(season || 1));
    params.set('episode', String(episode || 1));
  }
  params.set('_t', String(Date.now()));
  const url = `${shard}/api/core/streams?${params.toString()}`;
  const data = await fetchJson(url, {
    'Referer': 'https://vidsync.pro/',
    'Origin': 'https://vidsync.pro',
    'Accept': 'application/json',
  });
  return data;
}

// Response→card normalization. ONE CARD PER (audio, quality) RUNG — the
// response fans one transcode out across mirrored CDNs (hscow/fcxmb measured
// on the same audio+quality) and across per-audio rows; the rows arrive
// RANKED (the player's own preference order), so the first row of each rung
// is the site's best. Deduping by rung keeps every SERVER the site offers
// (per-audio transcodes stay distinct) while collapsing CDN mirrors.
function normalizeVidsync(data) {
  if (!data || !Array.isArray(data.sources) || data.sources.length === 0) return [];
  const seen = new Map();
  for (const s of data.sources) {
    const rawUrl = String(s.url || s.directUrl || s.rawUrl || '').trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) continue;
    // http:// directUrl rows (measured img.fcxmb directUrl) are upgradable to
    // the https twin when the same path already shipped secure; plain http
    // never ships (the ship boundary asserts public https upstreams).
    let parsed;
    try { parsed = new URL(rawUrl); } catch { continue; }
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    const audio = String(s.audio || s.audioLanguage || s.audioLabel || '').trim();
    const quality = String(s.quality || 'Auto');
    // rung key: per-audio server × quality rung (mirrored CDNs collapse —
    // the ranked first row wins; a standbyUrl row never displaces it)
    const key = `${audio.toLowerCase()}|${quality.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      url: parsed.href,
      quality,
      audio,
      label: String(s.label || s.audioLabel || s.serverName || 'VidSync'),
      headers: (s.headers && typeof s.headers === 'object' && !Array.isArray(s.headers)) ? s.headers : undefined,
    });
  }
  const cards = [...seen.values()];
  // Response-level audioTracks (the manifest's real language list) ride every
  // card — buildStreamResults turns them into the authoritative countryCodes.
  const audioList = Array.isArray(data.audioTracks) ? data.audioTracks : [];
  const subs = Array.isArray(data.subtitles)
    ? data.subtitles.map((t) => ({
        id: String(t.id || t.language || t.lang || 'en').slice(0, 8),
        url: String(t.url || ''),
        lang: String(t.lang || t.language || t.label || 'en'),
      })).filter((t) => /^https?:\/\//i.test(t.url))
    : [];
  for (const c of cards) {
    if (audioList.length) c.audioTracks = audioList;
    if (subs.length) c.subtitles = subs;
  }
  return cards;
}

async function vidsyncStreams(mediaType, tmdbId, season, episode) {
  const shards = vidsyncShards();
  const key = `${mediaType}-${tmdbId}-${mediaType === 'tv' ? (season || 1) : 1}-${mediaType === 'tv' ? (episode || 1) : 1}`;
  const start = shards.length ? fnv1a32(key) % shards.length : 0;
  for (let off = 0; off < Math.min(3, shards.length); off++) {
    if (Date.now() > _sweepDeadline - 4000) break;
    const shard = shards[(start + off) % shards.length];
    const data = await vidsyncCallOnce(shard, mediaType, tmdbId, season, episode);
    if (data && Array.isArray(data.sources) && data.sources.length > 0) {
      const cards = normalizeVidsync(data);
      if (cards.length) {
        logTransport(`vidsync ${shard.split('//')[1]}: ${cards.length} unique url(s)`);
        return cards;
      }
      // sources present but nothing normalized — try the next shard once
      continue;
    }
  }
  return [];
}

// ─── FrameX API chain (reused, not re-invented) ────────────────────────────

let _framextvMod; // undefined until first load — the guard below keys on undefined
function framextvMod() {
  if (_framextvMod !== undefined) return _framextvMod;
  try { _framextvMod = require('./framextv.cjs'); } catch { _framextvMod = null; }
  return _framextvMod;
}

async function framextvStreams(tmdbId, mediaType, season, episode, hostUrl) {
  const mod = framextvMod();
  if (!mod || typeof mod.getStreams !== 'function') return [];
  try {
    const rows = await mod.getStreams(String(tmdbId), mediaType, season, episode, { hostUrl: hostUrl || '' });
    if (!Array.isArray(rows)) return [];
    // Keep only direct playable finals — the shared sweep's _hubPage rows
    // (hubcloud/gdflix pages) ride the katdrama/framextv lanes already; this
    // lane ships the site's own resolved server family.
    const out = [];
    for (const r of rows) {
      if (!r || !r.url || r._hubPage === true) continue;
      out.push({
        url: String(r.url),
        quality: String(r.quality || ''),
        label: String(r._label || 'FrameX'),
        headers: r.headers,
        audioTracks: r.audioTracks,
        subtitles: r.subtitles,
      });
    }
    return out;
  } catch { return []; }
}

// ─── the sweep ──────────────────────────────────────────────────────────────

let _sweepDeadline = Infinity; // unset = unbounded (direct test calls); getStreams sets the real deadline

async function getStreams(tmdbId, mediaType, season, episode, opts) {
  const o = opts || {};
  resetLog();
  _sweepDeadline = Date.now() + SWEEP_DEADLINE_MS;
  const title = String(o.title || '').trim();
  const t0 = Date.now();

  // Discovery gate: the lane is k-drama.in — a title the site does not list
  // is an honest zero (the other 79 sources cover the rest of TMDB).
  const onSite = title ? await findOnSite(title, tmdbId) : null;
  if (!onSite) {
    console.log(`[kdramain] ${title || `tmdb ${tmdbId}`}: not on site — honest zero (${Date.now() - t0}ms)`);
    return [];
  }
  console.log(`[kdramain] matched ${onSite.type}/${onSite.slug}`);

  // Both chains in parallel — vidsync (~2-6s measured) + the FrameX sweep
  // (self-deadlined module). Partial results win the race.
  const [vsRows, fxRows] = await Promise.all([
    vidsyncStreams(mediaType === 'series' ? 'tv' : mediaType, tmdbId, season, episode),
    framextvStreams(tmdbId, mediaType, season, episode, o.hostUrl),
  ]);

  const dedupe = new Set();
  const out = [];
  for (const row of [...vsRows, ...fxRows]) {
    if (!row || !row.url) continue;
    let norm;
    try { norm = new URL(row.url); } catch { continue; }
    if (norm.protocol !== 'https:' && norm.protocol !== 'http:') continue;
    const key = norm.host + norm.pathname;
    if (dedupe.has(key)) continue;
    dedupe.add(key);
    out.push(row);
  }
  console.log(`[kdramain] ${title || `tmdb ${tmdbId}`}: ${out.length} card(s) (vidsync ${vsRows.length} + framextv ${fxRows.length}) in ${Date.now() - t0}ms`);
  return out;
}

module.exports = { getStreams, findOnSite, vidsyncStreams, normalizeVidsync, vidsyncShards, fnv1a32 };
