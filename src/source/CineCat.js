// src/source/CineCat.js
// beta.cinecat.eu — P-Stream-family site (sibling of aether.ist, Task 303)
// onboarded as source #77 via the site's OWN providers bundle, vendored
// verbatim (src/vendor/cinecat/, task 309).
//
// ─── WHY THE VENDORED BUNDLE (measured 2026-10-22, sandbox) ──────────────────
// CineCat ships its 9 stream sources as an obfuscated @p-stream/providers
// build evaluated client-side: Apollo (4K) 🌟 rank 10000, ZCDN 9900,
// Nesterov 🛰️ 9699, Velora 🚀 9599, Vienna 🎻 9598, Chase 🧣 9499 (movies),
// Stellar 🌠 600, Tokyo 🗼 332 (anime SUB/DUB/HSUB servers), Shibuya 🌸 206
// — 38 named servers total. Every source carries per-request SHA-256
// signing (`_pk` query param, `X-PS-Sig` header), rotating workers.dev
// mirrors and a zcdn→bluevelvet CDN rewrite; porting by hand would fork
// badly and rot with the next site deploy. The bundle is self-contained
// ESM (~4MB) that runs in Node with browser-ish globals (shim.mjs).
//
// ─── MEASURED PROTOCOL (sandbox, 2026-10-22) ─────────────────────────────────
//   zcdn  movie : GET zcdn.bluevelvet.space/cdn?tmdb=<id>&type=movie
//                 → {"ready":true,"url":".../play/<token>/master.m3u8"}
//   zcdn  show  : .../cdn?tmdb=<id>&type=tv&season=<s>&episode=<e>
//                 → 200 {"ready":true,...} | 202 {"ready":false} = title not
//                   pre-built upstream (honest zero; AOT S1E1 measured 202
//                   while Frieren S1E1 was ready)
//   Inception master 200 → 3840x2160 (16.2Mbps avc1.640033) / 1920x1080 /
//   1280x720 / 852x480, fMP4 VOD (init.mp4 + segN.m4s); segment 206 with
//   moof magic — DIRECT play, cors-allowed flag, zero proxy needed.
//   nesterov embeds (Moscow/Novo/Omsk) → zstream-proxy.bluevelvet.space
//   signed relay playlists, cors-allowed.
//   apollo.hls.lol was 522 (origin down) at measure time; vienna/chase/
//   shibuya (stream.maybeoneday.ch) and tokyo (stream.hls.lol 403) were
//   sandbox-egress-blocked — each source fails closed independently, so the
//   class lights up per-source as upstreams recover.
//
// ─── MAPPING ─────────────────────────────────────────────────────────────────
//   p-stream `stream` entries: { type: 'hls', playlist, captions, flags } or
//   { type: 'file', url, qualities: {4k|1080|…}, captions, headers }. Cards:
//   HLS → one card per entry with probed height (guessHeightFromPlaylist,
//   cached per playlist); file → one card per quality tier (4K first).
//   captions → meta.subtitles [{id,url,lang}] (StreamResolver attaches).
//   Task 308 doctrine: card titles = requested title (+year) + server +
//   quality — never provider branding.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear } from '../utils/index.js';
import { Source } from './Source.js';
import { loadCinecatProviders, CINECAT_SOURCE_IDS, prettyServerName } from '../vendor/cinecat/shim.mjs';

const SOURCE_TIMEOUT_MS = 14_000;   // per p-stream source (apollo 522 measured 19.7s — cut it)
const EMBED_TIMEOUT_MS = 10_000;    // per named server
const PROBE_TIMEOUT_MS = 4_000;     // master.m3u8 height probe
const MAX_EMBEDS_PER_SOURCE = 8;

// Height probe cache — playlist → { height, ts } (30min; tokens rotate).
const probeCache = new Map();
const PROBE_TTL = 30 * 60 * 1000;

function heightLabel(height) {
  if (!height) return 'Auto';
  if (height >= 2000) return '4K';
  return `${height}p`;
}

function heightRank(height) {
  if (!height) return 0;
  if (height >= 2000) return 2160;
  return height;
}

export class CineCat extends Source {
  constructor(fetcher) {
    super();
    this.id = 'cinecat';
    this.label = 'CineCat';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://beta.cinecat.eu';
    this.fetcher = fetcher;
    // ZCDN play tokens are opaque; rotate conservatively like the febbox family
    this.ttl = 30 * 60 * 1000;
    this.tags = ['HLS', '4K', '1080p', 'Multi-Server', 'Subtitles', 'Anime', 'Fast'];
    // Route cards through NuvioExtractor (same declaration as Mapple/Vidy/
    // CineLite). CineCat cards are cors-allowed with NO required headers, so
    // the Nuvio "No Referer, no forceHls → direct URL" path ships them as
    // direct-play HLS — without this flag ExtractorRegistry has NO extractor
    // for zcdn.bluevelvet.space / zstream-proxy.bluevelvet.space URLs and the
    // Task-141 silent-drop (`if (!extractor) return []`) zeroed the source.
    this.usesNuvioExtractor = true;
  }

  async handleInternal(ctx, _type, id) {
    const log = (m) => console.log(`[cinecat] ${m}`);

    // 1. TMDB anchor (p-stream sources key off tmdbId; shows need season/episode)
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const isTv = Boolean(tmdbId.season);

    // Task 308 doctrine: cards carry the REQUESTED title+year, never branding
    const [metaName, metaYear] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const safeName = String(metaName || '').trim() || 'CineCat';
    const safeYear = metaYear ? String(metaYear) : '';
    const titleBase = `${safeName}${safeYear ? ` (${safeYear})` : ''}${isTv ? ` • S${String(tmdbId.season).padStart(2, '0')}E${String(tmdbId.episode || 1).padStart(2, '0')}` : ''}`;

    // 2. Vendored bundle (lazy, once per process)
    let providers;
    try {
      providers = await loadCinecatProviders();
    } catch (e) {
      log(`bundle load failed: ${e?.message || e}`);
      return [];
    }

    // p-stream media shape
    const media = {
      type: isTv ? 'show' : 'movie',
      releaseYear: safeYear ? parseInt(safeYear, 10) || 0 : 0,
      imdbId: id && id.id ? String(id.id) : undefined,
      tmdbId: String(tmdbId.id),
      title: safeName,
    };
    if (isTv) {
      media.season = {
        number: tmdbId.season,
        tmdbId: String(tmdbId.id),
        episodes: [{ id: String(tmdbId.episode || 1), number: tmdbId.episode || 1, title: '', tmdbId: String(tmdbId.id) }],
      };
      media.episode = { id: String(tmdbId.episode || 1), number: tmdbId.episode || 1, title: '', tmdbId: String(tmdbId.id) };
    }

    const loggers = { warn() { }, info() { }, debug() { }, error() { } };

    // 3. Sweep all 9 sources in parallel; each fails closed independently
    const srcRes = await Promise.all(CINECAT_SOURCE_IDS.map(async (sid) => {
      try {
        const res = await Promise.race([
          providers.runSourceScraper({ id: sid, media, loggers }),
          new Promise((r) => setTimeout(() => r(null), SOURCE_TIMEOUT_MS)),
        ]);
        if (!res) { log(`${sid}: timeout (${SOURCE_TIMEOUT_MS}ms)`); return { sid, streams: [], embeds: [] }; }
        return { sid, streams: Array.isArray(res.stream) ? res.stream : [], embeds: Array.isArray(res.embeds) ? res.embeds : [] };
      } catch (e) {
        log(`${sid}: ${(e?.message || e).toString().slice(0, 120)}`);
        return { sid, streams: [], embeds: [] };
      }
    }));

    // 4. Fan out to named servers (embeds) — dedupe by embedId, bounded
    const seenEmbeds = new Set();
    const embedJobs = [];
    for (const { sid, embeds } of srcRes) {
      for (const emb of embeds.slice(0, MAX_EMBEDS_PER_SOURCE)) {
        const eid = emb?.embedId;
        if (!eid || seenEmbeds.has(eid) || !emb.url) continue;
        seenEmbeds.add(eid);
        embedJobs.push({ sid, emb });
      }
    }
    const embedRes = await Promise.all(embedJobs.map(async ({ sid, emb }) => {
      try {
        const res = await Promise.race([
          providers.runEmbedScraper({ id: emb.embedId, url: emb.url, media, loggers }),
          new Promise((r) => setTimeout(() => r(null), EMBED_TIMEOUT_MS)),
        ]);
        if (!res) { log(`${emb.embedId}: timeout`); return { embedId: emb.embedId, sid, streams: [] }; }
        return { embedId: emb.embedId, sid, streams: Array.isArray(res.stream) ? res.stream : [] };
      } catch (e) {
        log(`${emb.embedId}: ${(e?.message || e).toString().slice(0, 120)}`);
        return { embedId: emb.embedId, sid, streams: [] };
      }
    }));

    // 5. Flatten p-stream entries → (entry, serverLabel) tuples
    const entries = [];
    for (const { sid, streams } of srcRes) {
      for (const st of streams) entries.push({ st, server: prettyServerName(sid) });
    }
    for (const { embedId, streams } of embedRes) {
      for (const st of streams) entries.push({ st, server: prettyServerName(embedId) });
    }
    if (!entries.length) return [];

    // 6. Map to addon cards
    const seen = new Set();
    const results = [];
    // Height probe via plain fetch (NOT the ctx-bound fetcher — the probe
    // must not depend on addon Fetcher quirks; it is a best-effort label).
    const PROBE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const probeHeight = async (playlistUrl) => {
      const cached = probeCache.get(playlistUrl);
      if (cached && Date.now() - cached.ts < PROBE_TTL) return cached.height;
      let height;
      try {
        const res = await fetch(playlistUrl, { headers: { 'User-Agent': PROBE_UA }, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
        if (res.ok) {
          const text = await res.text();
          if (text.startsWith('#EXTM3U')) {
            const heights = Array.from(text.matchAll(/\d+x(\d+)|(\d+)p/g))
              .map((m) => parseInt(m[1] || m[2], 10))
              .filter((h) => Number.isFinite(h));
            if (heights.length) height = Math.max(...heights);
          }
        }
        try { res.body?.cancel().catch(() => { }); } catch { }
      } catch { /* probe is best-effort */ }
      probeCache.set(playlistUrl, { height, ts: Date.now() });
      if (probeCache.size > 300) {
        const now = Date.now();
        for (const [k, v] of probeCache) if (now - v.ts > PROBE_TTL) probeCache.delete(k);
      }
      return height;
    };

    await Promise.all(entries.map(async ({ st, server }) => {
      if (!st) return;
      const captions = Array.isArray(st.captions)
        ? st.captions.filter((c) => c && c.url).map((c) => ({
          id: String(c.id || c.language || c.label || 'en').slice(0, 8),
          url: c.url,
          lang: String(c.language || c.label || c.lang || 'en'),
        }))
        : [];
      const subtitles = captions.length ? captions : undefined;

      const pushCard = (urlStr, label, releaseName) => {
        let u;
        try { u = new URL(urlStr); } catch { return; }
        if (!/^https?:$/.test(u.protocol)) return;
        // Per-title URL FRAGMENT discriminator. Fragments never reach the
        // upstream server (HTTP spec) but DO change url.href, which gives
        // every title its own ExtractorRegistry.urlResultCache key. Measured
        // prod hazard without it: tokyo embeds hand out TITLE-AGNOSTIC edge
        // URLs (atlantic.st/edge-*/hm-decoy/master.m3u8) — the second title
        // reusing the same href hit the 30min extractor cache and shipped
        // the FIRST title's baked meta ("Inception (2010) • Barcelona" on a
        // Frieren request). The fragment also protects tokenized URLs from
        // serving a sibling title's stale token through that same cache.
        u.hash = `phx-${tmdbId.id}${isTv ? `s${tmdbId.season}e${tmdbId.episode || 1}` : ''}`;
        if (seen.has(u.href)) return;
        seen.add(u.href);
        const height = heightRank(st._h);
        results.push({
          url: u,
          format: st.type === 'file' ? Format.mp4 : Format.hls,
          meta: {
            countryCodes: [CountryCode.multi, CountryCode.en],
            title: `${titleBase} • ${server}${label ? ` • ${label}` : ''}`,
            sourceId: this.id,
            sourceLabel: this.label,
            ...(height ? { height } : {}),
            ...(subtitles ? { subtitles } : {}),
            ...(releaseName ? { releaseName } : {}),
          },
        });
      };

      if (st.type === 'hls' && (st.playlist || st.url)) {
        const playlistUrl = st.playlist || st.url;
        st._h = await probeHeight(playlistUrl);
        pushCard(playlistUrl, heightLabel(st._h));
        return;
      }
      if (st.type === 'file' && st.url) {
        const qEntries = st.qualities && typeof st.qualities === 'object' ? Object.entries(st.qualities) : [];
        const order = ['4k', '1080', '1440', '720', '576', '480', '360'];
        qEntries.sort((a, b) => {
          const ia = order.indexOf(a[0].toLowerCase()); const ib = order.indexOf(b[0].toLowerCase());
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        });
        for (const [q, v] of qEntries) {
          if (!v?.url) continue;
          pushCard(v.url, q === '4k' ? '4K' : q);
        }
        // primary url as fallback when it adds nothing new
        if (!qEntries.length) pushCard(st.url, '');
        return;
      }
      if (st.url) {
        pushCard(st.url, '');
      }
    }));

    // 4K-first, then by probed height
    results.sort((a, b) => {
      const ha = heightRank(a.meta.height); const hb = heightRank(b.meta.height);
      return hb - ha;
    });

    log(`${results.length} cards from ${entries.length} entries (srcs ${srcRes.filter((r) => r.streams.length || r.embeds.length).length}/${CINECAT_SOURCE_IDS.length})`);
    return results;
  }
}
