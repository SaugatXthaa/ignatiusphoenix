// src/nuvio/vidbolt.cjs — VidBolt (vidbolt.xyz) provider (Task 596)
//
// Owner directive (2026-11-19): "After that also add these new source and make
// it work and get playable streams upto 4k with correct and enriched metadata
// … with subtitles … make sure to get all streams from all the servers and
// providers from those sources" + the uploaded reference implementation
// (upload/vidbolt.js) — ported to the addon's Source/provider architecture.
//
// MEASURED FIRST (2026-11-19, sandbox datacenter egress — scripts/probe3/4/10):
//   API: GET https://vidbolt.xyz/api/resolve?type=movie|tv&id=<tmdb>[&season=&episode=]
//        [&only=<server>] — 200 JSON {stream:{sources:[{url,kind,quality,language,label,master}]}}
//        CF-gated for bare fetches (403 headerless) — needs UA + Referer vidbolt.xyz
//        (+ Origin harmless). got-scraping not required (plain fetch with the
//        headers answers every time).
//   SERVERS (measured with sources counts for Obsession 1339713 / Dune2 693134
//        / Frieren S1E1 209867:1:1):
//     default (orion) — img.rousav.tech/media/<hash>/index.m3u8?api_key=…
//         master+child+seg HEADERLESS-verified: 200 vnd.apple.mpegurl, seg 206
//         TS magic 47 40 11 10; master carries EXT-X-MEDIA SUBTITLES (English
//         [CC]) + AUDIO groups; relative children (players resolve natively).
//     callisto — dash-hls-bridge.johndoesdmc.workers.dev/?url=<sacdn dash>
//         THE MULTI-LANGUAGE LANE: 8 sources per title measured (English /
//         Arabic sub / French / Latin American Spanish / Brazilian Portuguese
//         / Yoruba / Hindi / Indonesian / Tagalog…), 1080p+720p+480p rungs.
//         The bridge relays the caller's UA to the sacdn DASH CDN — short UA
//         → 502 "Upstream manifest returned 403"; full Chrome UA + Referer
//         vidbolt.xyz → master 200 (787KB child) + seg 206 fMP4 styp magic.
//         → ships /proxy-wrapped (the proxy injects the full UA + referer on
//         the whole rewritten tree; the wrap is the cross-device path — iOS
//         players never send custom headers).
//     quantum — proxy.vidbolt.xyz/m/<id> (rotating) → img1.fcxmb.com HLS;
//         fresh resolve → master 200 vnd.apple.mpegurl + seg 206 TS magic.
//         Old URLs 401 "invalid or expired" — the card TTL keeps cards inside
//         the URL lifetime (60s, re-resolved fresh at every play window).
//     vega — resolve TIMES OUT (10s, measured twice) → queried with a short
//         timeout, ships nothing when silent (honest).
//     quasar — 200 sources:0 (empty) → nothing to ship.
//   ANIME: Frieren S1E1 (tmdb 209867) answered 8 callisto sources with
//     sub/dub language faces (English / Arabic sub / French / Hindi dub-class
//     / Indonesian / Indonesian sub / Tagalog) — the same TMDB-id path, so the
//     anime requirement rides this source natively.
//
// METADATA: quality/height parse from the API's own quality field; the
// language face rides the stream TITLE verbatim (e.g. "Arabic sub 1080p") —
// enrichMeta §10 parses real language tokens from the title/release text (the
// Task-571 sub-compound law stamps NO audio for "X sub" faces); nothing is
// invented, no hardcoded language tables.

'use strict';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://vidbolt.xyz';
const REFERER = BASE + '/';
// default resolve (orion-class) + the only= server lanes. vega keeps a SHORT
// timeout (measured silent-timeout twice); quasar answers empty — both are
// queried so a future upstream change surfaces automatically.
const ONLY_SERVERS = ['callisto', 'quantum', 'vega', 'quasar'];
// Task 596 storm-budget law (measured on the real /stream wire): the source
// must finish INSIDE the response window (movies4u lands at ~10.8s under the
// same 82-source storm; vidbolt's first budget — 5×6.5s calls + the Fetcher's
// got-scraping fallback — measured landing its 29 results AFTER the response
// flushed = 0 cards on the wire despite the debug/source count). 4.5s per
// call, 9s wall cap, ≤10s retry budget — the same class the Atlantic/DesiFlix
// wrappers run.
const RESOLVE_TIMEOUT_MS = 4500;
const VEGA_TIMEOUT_MS = 3000;
const TOTAL_DEADLINE_MS = 9000;
// The callisto bridge relays the caller's UA upstream — short UAs 403 at the
// sacdn CDN (measured). The card rides /proxy anyway (the proxy sends THIS UA).
const BRIDGE_UA = UA;

function heightOf(quality) {
  const m = String(quality || '').match(/(\d{3,4})/);
  return m ? parseInt(m[1], 10) : 0;
}

function isBridgeUrl(url) {
  return /dash-hls-bridge|workers\.dev/i.test(url);
}

function isQuantumUrl(url) {
  return /proxy\.vidbolt\.xyz/i.test(url);
}

async function fetchResolve(net, params, timeoutMs, deadline) {
  if (deadline && Date.now() >= deadline - 300) return null;
  let url = BASE + '/api/resolve?type=' + encodeURIComponent(params.type) + '&id=' + encodeURIComponent(params.id);
  if (params.type === 'tv') url += '&season=' + (params.season || 1) + '&episode=' + (params.episode || 1);
  if (params.only) url += '&only=' + encodeURIComponent(params.only);
  try {
    const text = await net.getText(url, {
      timeoutMs,
      headers: { 'User-Agent': UA, Referer: REFERER, Origin: BASE, Accept: 'application/json' },
    });
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function sourcesOf(json) {
  const stream = json && typeof json === 'object' ? json.stream : null;
  const arr = stream && Array.isArray(stream.sources) ? stream.sources : [];
  const out = [];
  for (const s of arr) {
    if (!s || typeof s !== 'object') continue;
    const url = String(s.url || '').trim();
    if (url.indexOf('http') !== 0) continue;
    out.push({
      url,
      kind: String(s.kind || ''),
      quality: String(s.quality || ''),
      language: String(s.language || ''),
      label: String(s.label || ''),
      master: String(s.master || ''),
    });
  }
  return out;
}

async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  const net = preloaded && preloaded.net;
  if (!net || typeof net.getText !== 'function') return [];
  const deadline = Date.now() + TOTAL_DEADLINE_MS;
  const type = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';
  const base = { type, id: String(tmdbId), season: Number(season) || 1, episode: Number(episode) || 1 };

  const jobs = [fetchResolve(net, base, RESOLVE_TIMEOUT_MS, deadline)];
  for (const only of ONLY_SERVERS) {
    jobs.push(fetchResolve(net, { ...base, only }, only === 'vega' ? VEGA_TIMEOUT_MS : RESOLVE_TIMEOUT_MS, deadline));
  }
  const settled = await Promise.allSettled(jobs);
  const jsons = settled.map(r => (r.status === 'fulfilled' ? r.value : null)).filter(Boolean);

  const out = [];
  const seen = {};
  for (const json of jsons) {
    for (const src of sourcesOf(json)) {
      if (seen[src.url]) continue;
      seen[src.url] = true;
      const height = heightOf(src.quality);
      const bridge = isBridgeUrl(src.url);
      const quantum = isQuantumUrl(src.url);
      // Title face: the API's own language + quality tokens verbatim
      // ("Arabic sub 1080p" → §10 parses the sub-compound, no audio stamp;
      // "English 1080p" → audio face). Server name rides name (Callisto/Quantum).
      const langFace = src.language ? src.language + ' ' : '';
      const stream = {
        url: src.url,
        quality: height ? height + 'p' : (src.quality || undefined),
        title: (langFace + (height ? height + 'p' : src.quality || '')).trim() || 'HLS',
        name: 'VidBolt ' + src.kind.toUpperCase(),
        size: '',
        headers: bridge || quantum
          ? { Referer: REFERER, 'User-Agent': BRIDGE_UA }
          : undefined,
      };
      out.push(stream);
    }
  }
  return out;
}

module.exports = { getStreams, _test: { heightOf, isBridgeUrl, sourcesOf } };
