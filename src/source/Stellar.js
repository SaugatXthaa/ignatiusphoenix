// src/source/Stellar.js
// stellar.gdn — movies/TV/anime via the wasm-bindgen engine protocol (Task 220).
//
// ─── UPSTREAM PROTOCOL (2026-10-08, verified end-to-end from sandbox) ────────
// The old SHA-256 PoW + AES-GCM /api/challenge → /api/resolve pair is GONE
// (both endpoints 404). The site now ships a Rust/wasm-bindgen engine:
//
//   engine.js + engine.wasm (static assets on stellar.gdn, cached 4h)
//     → set_time_offset(0) + init_session()
//     → POST api.stellar.gdn/api/r     { mediaType, id, season?, episode? }
//       → encrypted body/resp →
//         { url, subtitles[], source, format, quality,
//           qualities: [{quality, url, format}],
//           availableSources: [Miami, Boise, Atlanta, Orlando, Tampa, Dallas,
//                              Nova, Paris], sourceLanguages: {...} }
//     → each availableSources entry is selectable via { source: '<name>' }
//     → POST api.stellar.gdn/api/download { type, id, season?, episode? } →
//         { title, year, files: [{label, file_name, release, resolution,
//                                 size, urls[]}] }   (2160p BluRay REMUX etc.)
//
// Measured 2026-10-08: Inception → Miami HLS 4k/1080p/720p/480p, master m3u8
// 200; Breaking Bad S1E1 → same ladder; Frieren S1E1 → 1080p/720p/360p;
// download → "2160p BluRay REMUX DV HDR H265 65.95 GB" direct files.
//
// ─── Playability notes ───────────────────────────────────────────────────────
// - HLS playlists 403 WITHOUT Referer: https://stellar.gdn/ (hotlink gate,
//   measured). HLS cards carry Referer+Origin so NuvioExtractor routes them
//   through /proxy with both attached (Task 215 proxy propagates origin= onto
//   the whole m3u8 tree). /api/download direct files keep direct play.
// - Subtitles arrive per-response (usually []); mapped when present.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import bytes from 'bytes';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, parseHeight } from './nuvioHelpers.js';
import { encodeDl, heightOf } from '../utils/playtimeResolve.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
// CJS on purpose: the engine harness must survive ESM reloads (module-level
// engine cache) — same reason videasy.cjs is loaded via createRequire.
const engine = require_(path.join(__dirname, '..', 'nuvio', 'stellar_engine.cjs'));

const PARALLEL_SOURCES = 4; // extra servers resolved per request (besides default)

// Task 150: the raw engine sweep shared by handleInternal AND the /dl
// play-time resolver (playtimeResolve.js) — single source of truth for the
// resolve + fan-out + /api/download flow (rule 82: shared-boundary control,
// not per-call-site duplication). Returns { entries, dlFiles } or null.
export async function stellarEngineStreams(tmdbIdStr, mediaType, season, episode) {
  if (engine.isDown()) {
    console.log('[stellar] engine cooldown (asset fetch failed recently) — fast-fail');
    return null;
  }
  const bindgen = await engine.ensureEngine();
  if (!bindgen) return null;

  const reqPayload = { mediaType, id: String(tmdbIdStr) };
  if (mediaType === 'tv') {
    reqPayload.season = season;
    reqPayload.episode = episode;
  }

  let base;
  try {
    base = await engine.callEncrypted(bindgen, '/api/r', reqPayload);
  } catch (e) {
    console.log(`[stellar] /api/r failed: ${e?.message || e}`);
    return null;
  }
  if (!base || !base.url) return null;

  // Fan out to the other available servers (bounded parallel) — each source
  // is its own CDN (Miami/Boise/… per sourceLanguages; Dallas measured auto).
  const extraSources = (base.availableSources || []).filter((s) => s && s !== base.source).slice(0, PARALLEL_SOURCES);
  const extraResults = await Promise.allSettled(extraSources.map((src) =>
    engine.callEncrypted(bindgen, '/api/r', { ...reqPayload, source: src }, 20000)));

  // Collect (server, quality, url) tuples, dedupe by URL.
  const entries = [];
  const pushRes = (res, fallbackLabel) => {
    if (!res || res.status !== 'fulfilled' || !res.value || !res.value.url) return;
    const data = res.value;
    const server = data.source || fallbackLabel || 'Stellar';
    const qUrl = new Map();
    for (const q of (data.qualities || [])) {
      if (q?.url && !qUrl.has(q.url)) qUrl.set(q.url, q.quality);
    }
    if (!qUrl.has(data.url)) qUrl.set(data.url, data.quality || 'auto');
    for (const [u, q] of qUrl) entries.push({ server, quality: q, url: u, subtitles: data.subtitles || [] });
  };
  pushRes({ status: 'fulfilled', value: base }, 'Stellar');
  extraResults.forEach((r, i) => pushRes(r, extraSources[i]));

  // Download (DL) files — 2160p BluRay REMUX / WEB-DL direct MKV/MP4.
  let dlFiles = [];
  try {
    const dlPayload = { type: mediaType, id: String(tmdbIdStr) };
    if (mediaType === 'tv') {
      dlPayload.season = season;
      dlPayload.episode = episode;
    }
    const dl = await engine.callEncrypted(bindgen, '/api/download', dlPayload, 20000);
    dlFiles = (dl?.files || []).filter((f) => f?.urls?.[0]);
  } catch (e) {
    console.log(`[stellar] /api/download failed (non-fatal): ${e?.message || e}`);
  }

  if (!entries.length && !dlFiles.length) return null;
  return { entries, dlFiles };
}

export class Stellar extends Source {
  constructor(fetcher) {
    super();
    this.id = 'stellar';
    this.label = 'Stellar';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://stellar.gdn';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // Task 110 auto-registration flags — usesNuvioExtractor routes the HLS/DL
    // cards through NuvioExtractor (→ /proxy with Referer+Origin, and origin=
    // propagated onto the whole m3u8 tree). WITHOUT this flag the sourceId is
    // missing from NUVIO_ROUTED_SOURCE_IDS, ExtractorRegistry finds no claimant
    // for the rotating CDN hosts (reallyfast.ch → plumbingservice.cc measured
    // within one day) and drops EVERY card — the Task 167 registration trap.
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '4K', '1080p', 'Multi-Server', 'Downloads', 'Subtitles'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const mediaType = tmdbId.season ? 'tv' : 'movie';

    const raw = await stellarEngineStreams(String(tmdbId.id), mediaType, tmdbId.season, tmdbId.episode);
    if (!raw) return [];
    const { entries, dlFiles } = raw;

    // ── HLS cards ──
    const seen = new Set();
    const hlsStreams = [];
    for (const en of entries) {
      if (seen.has(en.url)) continue;
      seen.add(en.url);
      const height = parseHeight(en.quality) || 1080;
      const is4k = /4k|2160/i.test(en.quality);
      const subs = (en.subtitles || []).map((s, i) => ({
        id: String(s.lang || s.language || i),
        url: s.file || s.url,
        lang: s.label || s.lang || s.language || 'English',
      })).filter((s) => s.url);
      hlsStreams.push({
        url: en.url,
        quality: height === 2160 || is4k ? '4K' : height + 'p',
        title: `[Stellar ${en.server}] ${en.quality} HLS`,
        name: 'Stellar - ' + en.server,
        ...(subs.length ? { subtitles: subs } : {}),
        headers: { Referer: this.baseUrl + '/', Origin: this.baseUrl },
        _serverName: en.server,
      });
    }

    // ── DL file cards ──
    for (const f of dlFiles) {
      const height = parseHeight(f.resolution) || parseHeight(f.label) || 1080;
      const sizeMatch = String(f.size || '').match(/([\d.]+)\s*(GB|MB)/i);
      const fileSize = sizeMatch
        ? (sizeMatch[2].toUpperCase() === 'GB'
          ? Math.round(parseFloat(sizeMatch[1]) * 1024 * 1024 * 1024)
          : Math.round(parseFloat(sizeMatch[1]) * 1024 * 1024))
        : undefined;
      hlsStreams.push({
        url: f.urls[0],
        quality: height + 'p',
        title: `[Stellar DL] ${f.label || height + 'p'}${f.release ? ' · ' + f.release : ''}${sizeMatch ? ' · ' + sizeMatch[0] : ''}`,
        name: 'Stellar - DL ' + height + 'p',
        ...(fileSize ? { size: bytes(fileSize) } : {}),
        _serverName: 'DL ' + (f.release || height + 'p'),
        _fileSize: fileSize,
      });
    }

    const results = buildStreamResults({
      streams: hlsStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.en],
      ctx,
    });

    // Re-attach server names + file sizes for the formatter's serverName /
    // bytes fields (buildStreamResults consumes its own shape).
    for (const r of results) {
      const m = hlsStreams.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._serverName) r.meta.serverName = m._serverName;
      if (m._fileSize) r.meta.bytes = m._fileSize;
      // Task 276 — direct + proxyHeaders routing for the Referer-bearing HLS
      // tree (measured, not a guess): the 4K renditions moved to a signed
      // segment CDN (tinyeagle.top /vdb/<token>/seg-N-s2160p-*.m4s, fMP4-in-
      // HLS) whose openresty origin hard-403s EVERY /vdb/ path from
      // DATACENTER egress — garbage token, stellar Referer/Origin and a
      // Chrome UA all 403 identically while / (root) answers 200 — so the
      // old /proxy wrap (Render's datacenter IP) can never fetch those
      // segments (user screenshots: mpv "HTTP error 403 Forbidden" on
      // /proxy?url=…seg-8/12-s2160p…). The playlist itself still loads
      // through /proxy (segments were requested = master resolved), but the
      // whole tree must now ride the PLAYER's residential IP. The family
      // also ROTATES (reallyfast → plumbingservice → tinyeagle measured), so
      // no hostname list can track it — the source-level flag is the
      // rotation-proof discriminator. meta.nuvioDirectWithHeaders is the
      // existing Task-48 hook (atlantic/vixsrc precedent): NuvioExtractor
      // ships the playlist URL unchanged with requestHeaders{Referer, Origin,
      // UA} → behaviorHints.proxyHeaders.request; the player fetches the
      // whole m3u8 tree from its own IP with the card's headers. DL cards
      // (no headers, direct files) are untouched.
      if (m.headers?.Referer) r.meta.nuvioDirectWithHeaders = true;
    }

    // Task 150: /dl play-time wrap — AFTER the meta re-attach above (it
    // matches hlsStreams by the original url, which the wrap replaces).
    // stellar finals rotate reallyfast → plumbingservice → tinyeagle and
    // their tokens drift within minutes; Stremio's unbounded client cache
    // serves dead cards at play (user-reported 403s on stellar picks). The
    // stable /dl card re-runs the PoW resolve at play and 302s DIRECT to a
    // fresh stream — the card's proxyHeaders (Referer/Origin stellar.gdn,
    // Task 276 direct+headers routing) persist across the redirect via the
    // player's ffmpeg protocol options, so whole-tree auth survives.
    // Alignment: buildStreamResults skips exactly (!url || !startsWith http
    // || URL-parse fail), one result per surviving stream, in order.
    const dlTags = [];
    for (const s of hlsStreams) {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
      try { new URL(s.url); } catch { continue; }
      dlTags.push({ h: heightOf(s.quality), srv: s._serverName || '' });
    }
    const dlWrapped = results.map((r, idx) => {
      const tag = dlTags[idx];
      if (!tag) return r;
      const dlUrl = new URL(
        `/dl/${encodeDl({ r: 'stellar', id: tmdbId.id, t: mediaType, s: tmdbId.season || 0, e: tmdbId.episode || 0, q: tag.h, srv: tag.srv })}`,
        ctx.hostUrl,
      );
      return { ...r, url: dlUrl };
    });

    console.log(`[stellar] ${title} → ${results.length} card(s) (${hlsStreams.length - dlFiles.length} hls + ${dlFiles.length} dl)`);
    return dlWrapped;
  }
}
