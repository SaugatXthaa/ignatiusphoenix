// src/source/Dexter.js — Dexter (dexter.pw) — movies/TV/anime, Task 166
//
// dexter.pw is a TMDB-keyed streaming SPA ("Stream · Watch Films & Series
// Online in 4K"). Reverse-engineered data plane (scripts/task166_dx_*, all
// measured live 2026-10-03):
//
//   GET /api/movie/{tmdbId}                    → detail JSON + sources[]
//   GET /api/tv/{tmdbId}/episode/{s}/{e}       → episode detail + sources[]
//   GET /api/s/{family}/movie/{tmdbId}         → HLS master (own servers)
//   GET /api/s/{family}/tv/{tmdbId}/{s}/{e}    → HLS master (own servers)
//   GET /api/subs/list/movie/{tmdbId}          → subtitle file list (OpenSubtitles
//           /tv/{tmdbId}/{s}/{e}                 + the site's own synced tracks)
//   GET /api/subs/file/{path}/{fileId}.vtt     → subtitle body (WEBVTT)
//
// Source objects: { id: "s21-movie-...", kind: "hls"|"embed", url, label,
// family, channel?: "sub"|"dub", note?, quick?, sticky?, sealed?, ownSubtitles? }.
// Only kind=hls is usable (embeds are external players). "sealed" sources are
// skipped (encrypted payloads).
//
// TWO distinct delivery classes (both verified from a datacenter IP):
//
//   • MOVIES (family s21/s20): the master lists ABSOLUTE variant playlists on
//     open CDN hosts (cno:vault domains, e.g. buswashsolarpanel.click). Every
//     playlist+segment answers 200 with ACAO:* , no Referer needed, Range →
//     206 (native seek), VOD playlists. → one DIRECT card per quality tier
//     (4K/1080p/720p/480p), zero dexter.pw dependency at play time.
//
//   • ANIME/TV (families s1..s19): per-episode servers; s18 = channel "sub"
//     (Japanese audio), s19 = channel "dub" (English), s1..s17 unlabeled
//     multi-audio mirrors. Their masters list RELATIVE "/api/v/{token}/"
//     variants proxied through dexter.pw itself — those trees answer WITHOUT
//     CORS headers (stremio-web hls.js would block) and need a non-curl
//     User-Agent (any player UA passes; bare/empty/curl is CF-403'd).
//     → one ADAPTIVE card per alive server routed through our /proxy
//     (forceHls=1: the proxy sends a browser UA, rewrites the relative
//     variant/segment tree onto our own origin, and adds CORS).
//
// Regular non-anime TV (Breaking Bad, Friends, …) has NO own servers —
// embed-only sources → this source honestly returns [] there (our other
// sources cover those titles).
//
// Headers gate (measured): /api/* requires ANY non-empty, non-curl
// User-Agent (Chrome/Lavf/mpv/VLC/Stremio/okhttp all 200; curl + empty 403).
// The addon's Fetcher sends a Chrome UA by default → passes. Subtitle VTT
// fetches ride the same rule and are wrapped in our /proxy for CORS.
//
// Subtitles: /api/subs/list returns { files: [{ id, lang, label, source,
// release, fps, synced?, rank }] }. For anime the "ap-*" files are the
// site's own tracks synced to its own servers (rank 1000; label distinguishes
// "English" vs "English CC (Dub)"). Top files (en-first, then rank) attach to
// every card as { id, url, lang } with the VTT wrapped through /proxy.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { NotFoundError } from '../error/index.js';
import { Source } from './Source.js';
import { withRetryOnEmpty } from './nuvioHelpers.js';
import { Format } from '../types.js';

const BASE = 'https://dexter.pw';
const MASTER_TIMEOUT = 8000;
const VARIANT_TIMEOUT = 6000;

// Width-driven quality mapping — scope-cropped masters (3840x1600 for The
// Dark Knight, 2592x1080 "1080p scope") must map by WIDTH, not height:
// w>=3400 → 2160, w>=1800 → 1080, w>=1150 → 720, else 480.
function heightFromResolution(w, h) {
  if (!w || !h) return undefined;
  if (w >= 3400) return 2160;
  if (w >= 1800) return 1080;
  if (w >= 1150) return 720;
  return 480;
}

// Parse an m3u8 master into [{ info, url }] pairs (url as written).
function parseMasterVariants(text) {
  const out = [];
  if (!text || !text.trim().startsWith('#EXTM3U')) return out;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
    let url = '';
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (!t || t.startsWith('#')) continue;
      url = t;
      break;
    }
    if (url) out.push({ info: lines[i], url });
  }
  return out;
}

function resolutionFromInfo(info) {
  const m = /RESOLUTION=(\d+)x(\d+)/i.exec(info || '');
  return m ? { w: parseInt(m[1], 10), h: parseInt(m[2], 10) } : null;
}

export class Dexter extends Source {
  constructor(fetcher) {
    super();
    this.id = 'dexter';
    this.label = 'Dexter';
    this.contentTypes = ['movie', 'series']; // anime rides the series/movie path via TMDB
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000; // masters/tokens measured stable; refresh half-hourly
    this.tags = ['HLS', '4K', 'Multi-Audio', 'Subtitles', 'Anime'];
    this.animeOnly = false;
  }

  // All /api/* routes need a non-curl browser UA (Fetcher's default passes)
  // and answer plain JSON. NotFoundError (404 "Not on this server" /
  // "No such subtitle") propagates to the caller to handle.
  async apiJson(ctx, path) {
    return this.fetcher.json(ctx, new URL(`${BASE}${path}`));
  }

  async fetchText(ctx, urlOrPath, timeout) {
    const url = urlOrPath.startsWith('http') ? new URL(urlOrPath) : new URL(`${BASE}${urlOrPath}`);
    return this.fetcher.text(ctx, url, { timeout: timeout || MASTER_TIMEOUT });
  }

  // ─── subtitles ───
  // subsPath: 'movie/{tmdb}' or 'tv/{tmdb}/{s}/{e}'. Returns [{ id, url, lang }]
  // with the VTT wrapped through our /proxy (dexter VTTs carry no CORS
  // headers; the proxy adds them and the browser UA).
  async fetchSubtitles(ctx, hostUrl, subsPath) {
    try {
      const data = await this.apiJson(ctx, `/api/subs/list/${subsPath}`);
      const files = Array.isArray(data?.files) ? data.files : [];
      if (!files.length) return [];
      // Priority: the site's own synced tracks (ap-*, rank 1000) first, then
      // English, then everything else by rank. Dedup by language, cap 6.
      const scored = files
        .filter(f => f && typeof f.id === 'string' && f.lang)
        .map(f => {
          let score = Number(f.rank) || 0;
          if (String(f.id).startsWith('ap-')) score += 10000; // synced to their own servers
          if (String(f.lang).toLowerCase().startsWith('en')) score += 5000;
          return { f, score };
        })
        .sort((a, b) => b.score - a.score);
      const seenLangs = new Set();
      const subs = [];
      for (const { f } of scored) {
        const lang = String(f.lang).toLowerCase().slice(0, 3);
        if (seenLangs.has(lang)) continue;
        seenLangs.add(lang);
        const vttUrl = new URL(`${BASE}/api/subs/file/${subsPath}/${f.id}.vtt`);
        const proxied = new URL('/proxy', hostUrl);
        proxied.searchParams.set('url', vttUrl.href);
        subs.push({ id: f.id, url: proxied.href, lang });
        if (subs.length >= 6) break;
      }
      return subs;
    } catch (e) {
      if (!(e instanceof NotFoundError) && e?.name !== 'NotFoundError') {
        // error classes here carry empty .message — log name+status instead
        console.log(`[dexter] subs list ${subsPath} failed: ${e?.name || 'Error'}${e?.status ? ` ${e.status}` : ''}`);
      }
      return [];
    }
  }

  // ─── card builders ───
  // Direct card: open CDN playlist (ACAO *, Range 206) — plays on every
  // client without touching dexter.pw. directPreferred skips the resolver's
  // generic needsProxy hop.
  buildDirectCard({ ctx, url, title, height, subs, serverLabel }) {
    return {
      url: new URL(url),
      format: Format.hls,
      meta: {
        countryCodes: [CountryCode.multi, CountryCode.en],
        // Task 498: profile face — §10 replaces extras with real release-text tokens
        staticAudioFace: true,
        title,
        sourceId: this.id,
        sourceLabel: this.label,
        ...(height && { height }),
        ...(subs.length && { subtitles: subs }),
        serverName: serverLabel,
        nuvioProvider: true,
        directPreferred: true,
      },
    };
  }

  // Proxied card: relative /api/v/ trees need UA injection + m3u8 rewriting
  // + CORS → /proxy with forceHls=1 (NuvioExtractor's forceHls branch).
  buildProxiedCard({ ctx, url, title, height, subs, serverLabel, countryCodes }) {
    return {
      url: new URL(url),
      format: Format.hls,
      meta: {
        countryCodes: countryCodes || [CountryCode.multi, CountryCode.en],
        title,
        sourceId: this.id,
        sourceLabel: this.label,
        ...(height && { height }),
        ...(subs.length && { subtitles: subs }),
        serverName: serverLabel,
        nuvioProvider: true,
        nuvioForceHls: true,
      },
    };
  }

  // Fetch a master playlist, return { text, variants } or null.
  async loadMaster(ctx, masterUrl) {
    try {
      const text = await this.fetchText(ctx, masterUrl, MASTER_TIMEOUT);
      if (!text || !text.trim().startsWith('#EXTM3U')) return null;
      return { text, variants: parseMasterVariants(text) };
    } catch (e) {
      // 404 "Not on this server" is the normal per-title miss — stay quiet.
      // NOTE: this codebase's error classes carry empty .message (url/status
      // ride as properties), so log name+status, not message.
      if (!(e instanceof NotFoundError) && e?.name !== 'NotFoundError') {
        console.log(`[dexter] master ${masterUrl} failed: ${e?.name || 'Error'}${e?.status ? ` ${e.status}` : ''}${e?.reason ? ` (${e.reason})` : ''}`);
      }
      return null;
    }
  }

  // Validate one absolute CDN variant playlist (200 + #EXTM3U + a segment).
  async validateVariant(ctx, url) {
    try {
      const text = await this.fetchText(ctx, url, VARIANT_TIMEOUT);
      if (!text || !text.trim().startsWith('#EXTM3U')) return false;
      return text.split(/\r?\n/).some(l => l && !l.startsWith('#'));
    } catch {
      return false;
    }
  }

  // ─── movies ───
  async handleMovie(ctx, tmdb, title, hostUrl) {
    let detail;
    try {
      detail = await this.apiJson(ctx, `/api/movie/${tmdb}`);
    } catch (e) {
      if (e instanceof NotFoundError || e?.name === 'NotFoundError') return [];
      throw e;
    }
    const hlsSources = (Array.isArray(detail?.sources) ? detail.sources : [])
      .filter(s => s && s.kind === 'hls' && s.sealed !== true && typeof s.url === 'string');
    if (!hlsSources.length) return [];

    // Task 167: fire subs in PARALLEL with master probing — a challenged
    // subs call (CF 403 → got-scraping fallback, up to ~10s) used to run
    // SERIALLY before the first master fetch and pushed the whole source
    // past the merged-sweep client budget (measured 13.7s on Frieren S1E1).
    // fetchSubtitles never throws (internal catch → []), so no rejection risk.
    const subsP = this.fetchSubtitles(ctx, hostUrl, `movie/${tmdb}`);
    const results = [];

    // Task 167: probe the first 3 families in PARALLEL (was serial per
    // family) — under merged-sweep CPU contention the serial chain stretched
    // the work phase past tight client budgets even after the wave-0
    // promotion. "First alive family wins" ordering is preserved by
    // iterating the loaded results in the original order.
    // Task 176 (user report: 4K plays but buffers every second): the s21 CDN
    // served 12.6 MB/s from a datacenter probe yet the user's route to it
    // stalls — one CDN family gives the player no alternative at the same
    // quality. Ship up to TWO alive families (s21 AND s20), deduped by CDN
    // hostname so a second family on the same hosts adds zero cards. Each
    // extra family is validated exactly like the first (validateVariant),
    // so a dead CDN never ships.
    const famProbe = await Promise.all(hlsSources.slice(0, 3).map(async (src) => {
      const masterUrl = src.url.startsWith('http') ? src.url : `${BASE}${src.url}`;
      return { src, master: await this.loadMaster(ctx, masterUrl) };
    }));
    const shippedCdnHosts = new Set();
    let familiesShipped = 0;
    for (const { src, master } of famProbe) {
      if (!master || !master.variants.length) continue;
      if (familiesShipped >= 2) break;

      const subs = await subsP;
      // Task 225: qualify the server tag with the channel note — Dexter's own
      // fleet labels are literally "Server N" (their API's label/origin
      // fields, ground truth, not fabricated junk), but the SUB/DUB channel
      // is the distinction the user actually navigates by on anime. The tag
      // renders "Server 18 · SUB" / "Server 19 · DUB" in {stream.server}.
      const serverLabel = (src.label || `Server ${src.family || ''}`)
        + (src.channel === 'sub' ? ' · SUB' : src.channel === 'dub' ? ' · DUB' : '');
      const seenTiers = new Set();
      let alive = 0;
      // Absolutize + classify each variant, then validate the open-CDN ones
      // in parallel (relative /api/v/ trees cannot be pre-validated — they
      // are proxied + rewritten instead).
      const parsed = master.variants.map(v => {
        const res = resolutionFromInfo(v.info);
        const height = res ? heightFromResolution(res.w, res.h) : undefined;
        const isRelative = !v.url.startsWith('http');
        return { v, height, isRelative, abs: isRelative ? `${BASE}${v.url}` : v.url };
      });
      const validations = await Promise.all(
        parsed.map(p => (p.isRelative ? Promise.resolve(true) : this.validateVariant(ctx, p.abs)))
      );
      for (let i = 0; i < parsed.length; i++) {
        const { height, isRelative, abs } = parsed[i];
        if (!height || seenTiers.has(height)) continue;
        if (!validations[i]) continue;
        // Task 176: CDN-host dedupe across families — an absolute variant on
        // a host we already shipped (from the first alive family) adds no
        // route diversity; skip it. Relative /api/v/ trees ride dexter.pw
        // itself (single host) — only ship those from the first family.
        let cdnHost = '';
        try { cdnHost = new URL(abs).hostname; } catch { }
        if (cdnHost && shippedCdnHosts.has(cdnHost)) continue;
        const resLabel = height >= 2160 ? '4K' : `${height}p`;
        const t = `${title} — Dexter · ${resLabel}`;
        if (isRelative) {
          results.push(this.buildProxiedCard({ ctx, url: abs, title: t, height, subs, serverLabel }));
        } else {
          results.push(this.buildDirectCard({ ctx, url: abs, title: t, height, subs, serverLabel }));
        }
        if (cdnHost) shippedCdnHosts.add(cdnHost);
        seenTiers.add(height);
        alive += 1;
      }
      if (alive > 0) familiesShipped += 1;
      if (familiesShipped >= 2) break; // Task 176: two CDN families max (was 1)
    }
    return results;
  }

  // ─── series / anime ───
  async handleSeries(ctx, tmdb, season, episode, title, hostUrl) {
    let detail;
    try {
      detail = await this.apiJson(ctx, `/api/tv/${tmdb}/episode/${season}/${episode}`);
    } catch (e) {
      if (e instanceof NotFoundError || e?.name === 'NotFoundError') return [];
      throw e;
    }
    const hlsSources = (Array.isArray(detail?.sources) ? detail.sources : [])
      .filter(s => s && s.kind === 'hls' && s.sealed !== true && typeof s.url === 'string');
    if (!hlsSources.length) return [];

    // Task 167: subs in parallel with the master probes (see handleMovie).
    const subsP = this.fetchSubtitles(ctx, hostUrl, `tv/${tmdb}/${season}/${episode}`);

    // Probe order: SUB channel first, DUB second, then unlabeled mirrors.
    // These are the anime sub/dub lanes the source explicitly tags.
    const byChannel = (ch) => hlsSources.filter(s => (s.channel || '') === ch);
    const unlabeled = hlsSources.filter(s => !s.channel);
    const probeList = [
      ...byChannel('sub').slice(0, 1),
      ...byChannel('dub').slice(0, 1),
      ...unlabeled.slice(0, 2),
    ].slice(0, 4);

    // Masters in parallel (8s cap each) — a "Not on this server" 404 just
    // drops that server from the probe list. masterUrl rides the result —
    // the proxied-card branch needs it (it is not in scope below).
    const loaded = await Promise.all(probeList.map(async (src) => {
      const masterUrl = src.url.startsWith('http') ? src.url : `${BASE}${src.url}`;
      const master = await this.loadMaster(ctx, masterUrl);
      return { src, master, masterUrl };
    }));

    const results = [];
    const seenServers = new Set();
    const subs = await subsP;
    for (const { src, master, masterUrl } of loaded) {
      if (!master || !master.variants.length) continue;
      const family = src.family || (src.id || '').split('-')[0].replace('s', '') || '?';
      const serverKey = String(family) + (src.channel || '');
      if (seenServers.has(serverKey)) continue;
      seenServers.add(serverKey);

      // Highest variant sets the card height (adaptive ladder per server).
      let maxHeight = 0;
      let hasRelative = false;
      for (const v of master.variants) {
        const res = resolutionFromInfo(v.info);
        if (res) maxHeight = Math.max(maxHeight, heightFromResolution(res.w, res.h) || 0);
        if (!v.url.startsWith('http')) hasRelative = true;
      }

      const isSub = (src.channel || '') === 'sub';
      const isDub = (src.channel || '') === 'dub';
      const channelLabel = isSub ? 'SUB (Japanese audio)' : isDub ? 'DUB (English)' : '';
      const resLabel = maxHeight >= 2160 ? '4K' : `${maxHeight || 1080}p`;
      const audioLabel = channelLabel ? `${channelLabel} · ${resLabel}` : resLabel;
      // Task 225: same channel-qualified tag as the series path (see comment there).
      const serverName = (src.label || `Server ${family}`)
        + (isSub ? ' · SUB' : isDub ? ' · DUB' : '');
      const t = `${title} — Dexter ${audioLabel} · ${serverName}`;
      const countryCodes = isSub
        ? [CountryCode.multi, CountryCode.ja]
        : isDub
          ? [CountryCode.multi, CountryCode.en]
          : [CountryCode.multi, CountryCode.en];

      if (hasRelative) {
        // Whole master (adaptive ladder of relative /api/v/ trees) rides our
        // /proxy — the rewriter absolutizes every variant + segment onto our
        // origin with the browser UA and CORS. True seek: VOD playlists.
        results.push(this.buildProxiedCard({
          ctx, url: masterUrl, title: t, height: maxHeight || 1080,
          subs, serverLabel: serverName, countryCodes,
        }));
      } else {
        // Absolute-CDN server (movie-style): ship the validated 4K/1080 tier
        // variants direct, one card per tier.
        const seenTiers = new Set();
        for (const v of master.variants) {
          const res = resolutionFromInfo(v.info);
          const height = res ? heightFromResolution(res.w, res.h) : undefined;
          if (!height || seenTiers.has(height)) continue;
          if (!(await this.validateVariant(ctx, v.url))) continue;
          seenTiers.add(height);
          const rl = height >= 2160 ? '4K' : `${height}p`;
          results.push(this.buildDirectCard({
            ctx, url: v.url,
            title: `${title} — Dexter ${channelLabel ? channelLabel + ' · ' : ''}${rl} · ${serverName}`,
            height, subs, serverLabel: serverName,
          }));
        }
      }
    }
    return results;
  }

  async handleInternal(ctx, type, id) {
    const hostUrl = ctx.hostUrl instanceof URL ? ctx.hostUrl : new URL(`https://${ctx.hostUrl}`);
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const run = async () => (isTv
      ? this.handleSeries(ctx, tmdbId.id, tmdbId.season, tmdbId.episode || 1, title, hostUrl)
      : this.handleMovie(ctx, tmdbId.id, title, hostUrl));

    const results = await Promise.race([
      withRetryOnEmpty(run, { maxTotalMs: 24000, tag: 'dexter' }),
      new Promise(r => setTimeout(() => r([]), 25000)),
    ]);
    const count = Array.isArray(results) ? results.length : 0;
    console.log(`[dexter] ${type} ${title} → ${count} card(s)`);
    return Array.isArray(results) ? results : [];
  }
}
