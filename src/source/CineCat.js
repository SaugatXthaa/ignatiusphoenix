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

const SOURCE_TIMEOUT_MS = 14_000;   // per p-stream source
// Task 310 measured: apollo (hls.lol origin) takes 19.4s to return its
// Cloudflare 522 and has yielded ZERO streams in every round (sandbox AND
// Render egress) — a per-source override cuts that dead tail so it cannot
// dominate the sweep budget. If the origin heals, 10s still ships real answers
// (every other source settles in <5s).
const SOURCE_TIMEOUT_OVERRIDES = { apollo: 10_000 };
const EMBED_TIMEOUT_MS = 12_000;    // per named server (raised 10→12: relay chains measured needing headroom)
const PROBE_TIMEOUT_MS = 4_000;     // master.m3u8 height probe
// Task 310: tokyo alone carries 9 anime servers (barcelona/marrakesh/seville/
// florence SUB+DUB, kyoto SUB/HSUB/DUB) — the old cap of 8 silently dropped
// one variant from EVERY anime request.
const MAX_EMBEDS_PER_SOURCE = 12;
// Hard wall for the whole cinecat sweep. The resolver gives each source 35s
// and the client budget is 40s — cinecat's own wall (incl. overlapped embed
// fan-out) must land inside with margin for TMDB lookups + height probes.
const TOTAL_BUDGET_MS = 28_000;

// ─── Task 310 measured hazard: the hm-decoy edge ────────────────────────────
// nesterov/tokyo relay embeds resolve to atlantic.st/edge-*/hm-decoy/* — a
// TITLE-AGNOSTIC edge (same path for Frieren, AOT, Inception...) that serves
// ONE fixed show regardless of the request (the AOT prod round shipped a card
// whose extractor-baked content was a different series entirely). Wrong
// content is worse than no content (Task 146 doctrine) → drop at card level
// and mark the feeding server noisy.
const DECOY_RE = /decoy/i;

// ─── Task 310: per-server reputation (in-process) ───────────────────────────
// Noisy servers (embed timeouts, errors, decoy hits with zero clean yields)
// demote for 30min: their cards sort below clean servers' cards. A success
// clears the demotion, so recovery is automatic on the next round.
const serverStats = new Map();
const DEMOTE_AFTER_BAD = 3;
const DEMOTE_TTL_MS = 30 * 60 * 1000;
function markServer(label, ok) {
  if (!label) return;
  const s = serverStats.get(label) || { good: 0, bad: 0, demotedUntil: 0 };
  if (ok) { s.good += 1; s.demotedUntil = 0; }
  else {
    s.bad += 1;
    if (s.bad >= DEMOTE_AFTER_BAD && s.good === 0) s.demotedUntil = Date.now() + DEMOTE_TTL_MS;
  }
  serverStats.set(label, s);
}
function serverDemoted(label) {
  const s = label && serverStats.get(label);
  return !!(s && s.demotedUntil > Date.now());
}

// ─── Task 310: relay-variant decode (velora family) ─────────────────────────
// p-stream relay embeds ship `hls|<…/master.m3u8?q=<base64url JSON>>` where q
// decodes to { v: [{ q: '2160p', u: <variant playlist> }], h: { origin,
// referer } } — the DIRECT per-quality variant playlists. Measured 2026-10-22:
// the relay master's own variant chain (zstream-proxy payloads) hard-gates
// datacenter egress (403 "nope" / 30s hang on every header combo), but the
// decoded variants fetch 200 (zenoak playlists need the embedded movy.sx
// Referer; stormhive init/segments are open, ftyp/moof magic verified) —
// shipping them with nuvioReferer → /proxy is the playable path, 4K included.
function decodeRelayVariants(rawUrl) {
  const s = String(rawUrl || '');
  if (!s.startsWith('hls|')) return null;
  let u;
  try { u = new URL(s.slice(4)); } catch { return null; }
  const q = u.searchParams.get('q');
  if (!q) return null;
  try {
    const j = JSON.parse(Buffer.from(q, 'base64url').toString('utf8'));
    if (!Array.isArray(j.v) || !j.v.length) return null;
    const variants = j.v.filter((x) => x && x.u && /^https?:\/\//i.test(String(x.u)));
    if (!variants.length) return null;
    let referer = j.h?.referer || null;
    let origin = j.h?.origin || null;
    if (referer && !origin) { try { origin = new URL(referer).origin; } catch { /* leave null */ } }
    return { variants, referer, origin };
  } catch { return null; }
}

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

    // 3+4. Sweep all 9 sources; each source's named servers fan out THE MOMENT
    // that source settles (overlapped — fast sources' embeds run during apollo's
    // known-dead tail instead of after it). Every source/embed fails closed
    // independently under its own timeout; the whole sweep honors one hard wall
    // (TOTAL_BUDGET_MS) so the resolver's 35s per-source timeout is never met
    // from the outside.
    const t0wall = Date.now();
    const deadline = t0wall + TOTAL_BUDGET_MS;
    const seenEmbeds = new Set();
    const embedJobs = [];
    const embedResults = [];

    const launchEmbeds = (sid, embeds) => {
      for (const emb of embeds.slice(0, MAX_EMBEDS_PER_SOURCE)) {
        const eid = emb?.embedId;
        if (!eid || seenEmbeds.has(eid) || !emb.url) continue;
        seenEmbeds.add(eid);
        // Relay-variant decode first (velora family): if the embed URL carries
        // the direct variant manifest, the server ALREADY answered — decode
        // beats the embed scraper (whose relay master chains through the
        // datacenter-gated zstream-proxy).
        const relay = decodeRelayVariants(emb.url);
        const job = (async () => {
          try {
            if (relay) {
              markServer(prettyServerName(eid), true);
              const streams = relay.variants.map((v) => ({
                type: 'hls',
                playlist: String(v.u),
                _forcedHeight: parseInt(v.q, 10) || undefined,
              }));
              const out = { embedId: eid, sid, streams, relayHeaders: relay };
              embedResults.push(out);
              return;
            }
            let res = null, timedOut = false;
            try {
              res = await Promise.race([
                providers.runEmbedScraper({ id: eid, url: emb.url, media, loggers }),
                new Promise((r) => setTimeout(() => { timedOut = true; r(null); }, EMBED_TIMEOUT_MS)),
              ]);
            } catch (e) {
              log(`${eid}: ${(e?.message || e).toString().slice(0, 120)}`);
              markServer(prettyServerName(eid), false);
              embedResults.push({ embedId: eid, sid, streams: [] });
              return;
            }
            if (timedOut || !res) {
              log(`${eid}: timeout (${EMBED_TIMEOUT_MS}ms)`);
              markServer(prettyServerName(eid), false);
              embedResults.push({ embedId: eid, sid, streams: [] });
              return;
            }
            const streams = Array.isArray(res.stream) ? res.stream : [];
            markServer(prettyServerName(eid), streams.length > 0);
            embedResults.push({ embedId: eid, sid, streams });
          } catch (e) {
            log(`${eid}: ${(e?.message || e).toString().slice(0, 120)}`);
            markServer(prettyServerName(eid), false);
            embedResults.push({ embedId: eid, sid, streams: [] });
          }
        })();
        job.catch(() => { }); // never let a detached embed reject unhandled
        embedJobs.push(job);
      }
    };

    const srcRes = await Promise.all(CINECAT_SOURCE_IDS.map(async (sid) => {
      try {
        const res = await Promise.race([
          providers.runSourceScraper({ id: sid, media, loggers }),
          new Promise((r) => setTimeout(() => r(null), SOURCE_TIMEOUT_OVERRIDES[sid] || SOURCE_TIMEOUT_MS)),
        ]);
        if (!res) { log(`${sid}: timeout (${SOURCE_TIMEOUT_OVERRIDES[sid] || SOURCE_TIMEOUT_MS}ms)`); return { sid, streams: [], embeds: [] }; }
        const streams = Array.isArray(res.stream) ? res.stream : [];
        const embeds = Array.isArray(res.embeds) ? res.embeds : [];
        if (embeds.length) launchEmbeds(sid, embeds);
        return { sid, streams, embeds };
      } catch (e) {
        log(`${sid}: ${(e?.message || e).toString().slice(0, 120)}`);
        return { sid, streams: [], embeds: [] };
      }
    }));

    // Embeds launched as their parents settled — wait for the stragglers only
    // until the hard wall (never past it; late results are discarded).
    const remainingMs = Math.max(0, deadline - Date.now());
    await Promise.race([Promise.all(embedJobs), new Promise((r) => setTimeout(r, remainingMs))]);
    // Snapshot whatever settled. Late arrivals keep running under their own
    // EMBED_TIMEOUT but never extend the request.

    // 5. Flatten p-stream entries → (entry, serverLabel) tuples
    const entries = [];
    for (const { sid, streams } of srcRes) {
      for (const st of streams) entries.push({ st, server: prettyServerName(sid), tier: 0 });
    }
    for (const { embedId, streams, relayHeaders } of embedResults) {
      for (const st of streams) {
        entries.push({
          st,
          server: prettyServerName(embedId),
          // Decoded relay variants: deterministic height (no probe needed) and
          // the relay's own headers for the /proxy whole-tree routing.
          headers: relayHeaders ? { referer: relayHeaders.referer, origin: relayHeaders.origin } : null,
          forcedHeight: st._forcedHeight || null,
          // tier 0 = decoded direct variants (measured playable); tier 1 =
          // relay masters and everything whose chain is unverified.
          tier: st._forcedHeight ? 0 : 1,
        });
      }
    }

    // Stellar fallback (Task 310): the bundle's stellar source scrapes
    // vixsrc.to server-side — CF-blocks DATACENTER egress (measured 403
    // challenge from sandbox AND Render, same wall the addon's own VixSrc
    // source documents in Task 41/48/51). When it yields nothing, ship the
    // proven VixSrc playlist contract under the Stellar label: the card goes
    // out DIRECT with proxyHeaders so the PLAYER's residential IP fetches it.
    const stellar = srcRes.find((r) => r.sid === 'stellar');
    if (stellar && !stellar.streams.length && !stellar.embeds.length) {
      const plPath = isTv
        ? `/api/playlist/${tmdbId.id}/${tmdbId.season}/${tmdbId.episode || 1}?token=`
        : `/api/playlist/${tmdbId.id}?token=`;
      entries.push({
        st: { type: 'hls', playlist: `https://vixsrc.to${plPath}` },
        server: 'Stellar',
        headers: { referer: 'https://vixsrc.to/', origin: 'https://vixsrc.to' },
        directShip: true,   // vixsrc.to 403s datacenter IPs — /proxy can never fetch it
        tier: 1,
      });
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

    await Promise.all(entries.map(async (entry) => {
      const { st, server } = entry;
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
        // Task 310 decoy filter — atlantic.st/edge-*/hm-decoy/* serves ONE
        // fixed show regardless of the requested title (measured wrong content
        // on prod rounds). Drop at card level, mark the server noisy.
        if (DECOY_RE.test(u.pathname)) {
          log(`decoy dropped: ${u.host}${u.pathname.slice(0, 60)}`);
          markServer(server, false);
          return;
        }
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
        const height = entry.forcedHeight ? heightRank(entry.forcedHeight) : heightRank(st._h);
        results.push({
          url: u,
          format: st.type === 'file' ? Format.mp4 : Format.hls,
          _tier: entry.tier || 0,
          _server: server,
          meta: {
            countryCodes: [CountryCode.multi, CountryCode.en],
            title: `${titleBase} • ${server}${label ? ` • ${label}` : ''}`,
            sourceId: this.id,
            sourceLabel: this.label,
            // Relay-variant headers (velora/zenoak class): nuvioReferer →
            // NuvioExtractor routes the whole HLS tree through /proxy with
            // the headers the upstream demands (measured: zenoak 403s
            // without its embedded movy.sx Referer).
            ...(entry.headers?.referer ? { nuvioReferer: entry.headers.referer } : {}),
            ...(entry.headers?.origin ? { nuvioOrigin: entry.headers.origin } : {}),
            // Stellar/vixsrc class: datacenter-blocked host — ship DIRECT
            // with proxyHeaders so the PLAYER's residential IP fetches it.
            ...(entry.directShip ? { nuvioDirectWithHeaders: true } : {}),
            ...(height ? { height } : {}),
            ...(subtitles ? { subtitles } : {}),
            ...(releaseName ? { releaseName } : {}),
          },
        });
      };

      if (st.type === 'hls' && (st.playlist || st.url)) {
        const playlistUrl = st.playlist || st.url;
        // Decoded relay variants carry a deterministic height (skip the probe);
        // directShip hosts are datacenter-blocked (the probe can never pass).
        if (!entry.forcedHeight && !entry.directShip) st._h = await probeHeight(playlistUrl);
        pushCard(playlistUrl, entry.forcedHeight ? heightLabel(entry.forcedHeight) : heightLabel(st._h));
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

    // Task 310 ordering: tier (decoded direct variants first) → noisy-server
    // demotion (clean servers' cards above demoted ones) → 4K-first, then by
    // probed height.
    results.sort((a, b) => {
      const ta = a._tier || 0; const tb = b._tier || 0;
      if (ta !== tb) return ta - tb;
      const da = serverDemoted(a._server) ? 1 : 0; const db = serverDemoted(b._server) ? 1 : 0;
      if (da !== db) return da - db;
      const ha = heightRank(a.meta.height); const hb = heightRank(b.meta.height);
      return hb - ha;
    });

    const demoted = [...serverStats.entries()].filter(([, s]) => s.demotedUntil > Date.now()).map(([k]) => k);
    log(`${results.length} cards from ${entries.length} entries (srcs ${srcRes.filter((r) => r.streams.length || r.embeds.length).length}/${CINECAT_SOURCE_IDS.length}, wall ${Date.now() - t0wall}ms${demoted.length ? `, demoted: ${demoted.join(',')}` : ''})`);
    return results;
  }
}
