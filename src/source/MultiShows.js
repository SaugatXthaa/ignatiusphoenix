// src/source/MultiShows.js
// multishows.top — movies / TV / anime via the Laravel+Livewire site
// (Task 173 reverse engineering; chain documented in src/nuvio/multishows.cjs)
//
// ─── What this source delivers ────────────────────────────────────────────────
// The site uploads per-title release files (WEB-DL/BluRay/HEVC, up to 4K) to
// the gdmirrorbot multi-host family. The two wired hosts — UpnShare
// (multishows.upns.ink) and StreamP2P (multishows.strp2p.com) — expose the
// SAME file as multi-audio HLS (e.g. Hindi + English DDP5.1 in one master,
// selected in-band by the player) plus side-loaded VTT subtitles:
//
//   multishows.top WAF (JS challenge, solved in-sandbox → wssplashchk)
//     → /search/<name> server-rendered cards (alt=title, span=year)
//     → movie|tv-show|episode page → Livewire watch-component snapshot
//     → /embed/<id> → gdmirrorbot/filesforever sid
//     → filesforever embedhelper2.php → per-host file codes (mresult b64)
//     → <host>/api/v1/video?id=<code> → AES-128-CBC hex payload (static key)
//     → { cfNative master.m3u8 (k/kx tokened), subtitle: {lang: vtt path} }
//
// Everything routes through NuvioExtractor (meta.nuvioProvider + nuvioReferer
// + nuvioOrigin) so /proxy rewrites the whole HLS tree with the host
// Referer/Origin. Subtitle VTTs are wrapped through /proxy as well (they
// need the host Referer + CORS the proxy injects, Task 60 normalization).
//
// Anime: the site hosts anime as tv-show entries with per-episode embeds
// (CR Audio / Sony YAY dubs as separate servers, sub+dub audio tracks inside
// the multi-audio masters) — the series path with S/E handles it natively.
// strmup.to (parked domain) and the Tryl pixeldrain-m3u8 server are
// intentionally not wired (dead on every probed title — Task 173 worklog).

import path from 'path';
import { fileURLToPath } from 'url';
import { multiShowsFallbackCards } from './multishowsAzona.js';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import {
  buildStreamResults,
  parseHeight,
  callNuvioProvider,
  normalizeAudioTracks,
  buildAudioLabel,
  withRetryOnEmpty,
} from './nuvioHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'multishows.cjs');

export class MultiShows extends Source {
  constructor(fetcher) {
    super();
    this.id = 'multishows';
    this.label = 'MultiShows';
    this.contentTypes = ['movie', 'series']; // anime rides the series path via TMDB
    this.countryCodes = [CountryCode.multi, CountryCode.en, CountryCode.hi];
    this.baseUrl = 'https://multishows.top';
    this.fetcher = fetcher;
    // Masters are k/kx tokened (~3.5h observed) — but the provider resolves
    // fresh tokens per request anyway; the TTL only governs the card cache.
    this.ttl = 30 * 60 * 1000; // Task 175: prod egress windows are intermittent (CF tarpits both public relays from Render) — a good pass must serve requests for longer
    // Task 110 auto-registration flags
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '4K', '1080p', 'Multi-Audio', 'Dual Audio', 'Anime', 'Subtitles'];
  }

  async handleInternal(ctx, type, id) {
    const hostUrl = ctx.hostUrl instanceof URL ? ctx.hostUrl : new URL(`https://${ctx.hostUrl}`);
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // The provider is title-search-based (the site has no TMDB-id API), so
    // the TMDB name+year ride into the provider as a JSON payload.
    const payload = JSON.stringify({ name, year });

    const run = () => callNuvioProvider(PROVIDER_PATH, {
      tmdbId: payload,
      mediaType: isTv ? 'series' : 'movie',
      season: tmdbId.season || null,
      episode: tmdbId.episode || null,
      timeoutMs: 25000,
    });

    // Task 175: run the provider (UpnShare/StreamP2P AES chain) and the
    // azona/earnvids fallback CONCURRENTLY. They share the page machinery
    // (src/nuvio/multishows.cjs findTitle/getDetailEmbeds/fetchSitePage —
    // single-flight per URL + page caches), so the parallel pass costs no
    // extra site fetches; and a file-dead provider pass can no longer starve
    // the fallback: the old sequential flow started the fallback only after
    // the 26s provider race — beyond the 35s source budget on Render, where
    // the site's host is TCP-blocked and every page goes through the relay.
    // Task 175b budgets: the provider's relayed pages can eat 15-20s under
    // allorigins storms (measured on prod) — the old 26s race left the host
    // chains starved right at "matched". Races now fit inside the 35s source
    // timeout with the fallback's tail protected.
    const provRun = Promise.race([
      withRetryOnEmpty(run, { maxTotalMs: 24000, tag: 'multishows' }),
      new Promise((r) => setTimeout(() => r([]), 30000)),
    ]).catch(() => []);
    const fbRun = Promise.race([
      multiShowsFallbackCards(ctx, this.fetcher, tmdbId, name, year, Boolean(tmdbId.season)),
      new Promise((r) => setTimeout(() => r([]), 32000)),
    ]).catch(() => []);
    const [provR, fbR] = await Promise.allSettled([provRun, fbRun]);
    const streams = (provR.status === 'fulfilled' && Array.isArray(provR.value)) ? provR.value : [];
    const fbCards = (fbR.status === 'fulfilled' && Array.isArray(fbR.value)) ? fbR.value : [];

    if (streams.length === 0 && fbCards.length === 0) {
      console.log(`[multishows] ${type} ${title} → 0 card(s)`);
      return [];
    }

    const results = [];
    for (const s of streams) {
      // Enrichment markers → StreamResolver.enrichMeta (quality is parsed by
      // buildStreamResults; filename carries codec/sourceType, e.g.
      // "…1080p_10bit_BluRay_HEVC_x265_Hindi_DVD_DD_5_1_…_ESub_…mkv")
      const height = parseHeight(s.quality) || parseHeight(s._filename) || parseHeight(s.title);
      const markers = [];
      const audioLabel = buildAudioLabel(normalizeAudioTracks(s.audioTracks), s.hasMultipleAudio);
      if (audioLabel) markers.push(audioLabel);
      else markers.push('English');
      if (height === 2160) markers.push('HEVC', 'HDR');
      if (/(web-?dl)/i.test(s._filename || '')) markers.push('WEB-DL');
      else if (/(bluray|bdrip)/i.test(s._filename || '')) markers.push('BluRay');
      else if (/(webrip)/i.test(s._filename || '')) markers.push('WEBRip');
      if (/(10bit)/i.test(s._filename || '')) markers.push('10bit');

      // Subtitle VTTs need the host Referer (hotlink gate) + CORS — wrap
      // through our /proxy (Task 60 subtitle normalization applies there).
      const subs = [];
      for (const sub of (s.subtitles || [])) {
        try {
          const proxied = new URL('/proxy', hostUrl);
          proxied.searchParams.set('url', sub.url);
          const referer = s.headers?.Referer;
          if (referer) proxied.searchParams.set('referer', referer);
          subs.push({ ...sub, url: proxied.href });
        } catch { /* best effort */ }
      }

      results.push(...buildStreamResults({
        streams: [{
          ...s,
          title: (s.title || '') + (markers.length ? ' ' + markers.join(' ') : ''),
          ...(subs.length ? { subtitles: subs } : { subtitles: undefined }),
        }],
        title,
        sourceId: this.id,
        sourceLabel: this.label,
        countryCodes: [CountryCode.multi, CountryCode.en, CountryCode.hi],
        ctx,
      }));
    }

    // Fallback cards are already Shape-A (built by buildFallbackCard) — merge
    // after the provider's enrichment, deduped by final URL (the provider's
    // upns/p2p masters and the fallback's earnvids/azonahub masters never
    // collide by host, but a retried pass can produce the same URL twice).
    for (const card of fbCards) {
      try {
        const key = card.url.href;
        if (results.some(r => r.url && r.url.href === key)) continue;
        results.push(card);
      } catch { /* defensive — a malformed fallback card never breaks the pass */ }
    }

    console.log(`[multishows] ${type} ${title} → ${results.length} card(s)${fbCards.length ? ` (${fbCards.length} azona/earnvids)` : ''}`);
    return results;
  }
}
