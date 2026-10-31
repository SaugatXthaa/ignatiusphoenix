// src/source/Vidy.js
// vidy.st — movies/TV/anime via the wecollege.net city-server API (Task 248)
//
// Reverse-engineered end-to-end (scripts/task248* are the evidence chain):
//   - 13 city servers swept in 429-safe batches (api.wecollege.net, enc=2
//     cipher ported byte-for-byte, magic "mvm1" verified live)
//   - miami/boise deliver 2160p/1080p/720p/480p (4K verified with ffprobe:
//     3840x2160 H.264+AAC, 5s extract OK)
//   - seattle/phoenix/atlanta/portland/reno/vegas deliver Auto/1080p classes
//   - austin delivers per-language tracks (Hindi/English/Tamil/Telugu)
//   - munich/berlin/paris/delhi/cancun/madrid deliver dubs (German/French/
//     Hindi/Spanish)
//   - ANIME (Task 249, doc-accurate): vidy.st's routes doc says anime uses
//     an AniList id plus episode (movies a TMDB id, series TMDB + s + e,
//     missing s/e default 1). The provider mirrors the site's anime player:
//     AniList GraphQL resolve (English title) → anime.vidy.st search →
//     anikoto/sources-id for SUB (dub=false) AND DUB (dub=true). Measured
//     2026-10-11: anikoto answers 200-with-empty (real-browser capture
//     agrees) while the search endpoint is healthy — while it stays empty,
//     anime falls back to the TMDB-TV city route (Jujutsu Kaisen S1E1
//     2160p verified live) and self-heals to the doc leg when upstream fills.
//
// Playback: every playlist host is Referer-gated (403 without
// `Referer: https://vidy.st/`) → cards ship that Referer and route through
// /proxy (meta.nuvioReferer), which also injects it on rewritten segments.
// Subtitle tracks are Referer-gated too → in-source-proxied via /proxy
// (AniPm pattern). The api.playhq.net sub wrapper measured HTTP 400 → skipped.
//
// Enriched metadata: quality parsed from the source (never guessed),
// audioTracks per language server, serverName = "Vidy <City>" per card
// (formatter identity chain, rules 34/35).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { createRequire } from 'module';
// Task 390 (audit-cf-run1: got-tier Vidy.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const require_ = createRequire(import.meta.url);
let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/vidy.cjs'); }
  catch (e) {
    console.error(`[vidy] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

const VIDY_REFERER = 'https://vidy.st/';

// Subtitle hosts whose wrapper measured dead → skipped (rule 31: never ship
// a dead subtitle URL; the site's own playhq sub-wrapper returned HTTP 400).
const DEAD_SUB_HOSTS = /api\.playhq\.net/i;

export class Vidy extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidy';
    this.label = 'Vidy';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://vidy.st';
    this.fetcher = fetcher;
    // Signed/auto URLs (reno q-param, paleoak signed paths, austin IP-locked)
    // rotate upstream — 10min like the cinebyrocks token class.
    this.ttl = 10 * 60 * 1000;
    // Task 110 capability auto-registration (sourceRegistry.cjs):
    this.usesNuvioExtractor = true;   // cards carry nuvioProvider meta → /proxy routing
    this.tags = ['HLS', '4K', '1080p', 'Multi-Server', 'Subtitles', 'Anime'];
  }

  // Task 416: the status monitor reads this after a zero basket — the
  // provider's own last-sweep failure signature (why the honest zero), so the
  // /status row explains the real cause (measured 2026-10-31: api.wecollege.net
  // IP-gates the server's egress with Cloudflare 403 block pages while the
  // same request shape returns a valid seed from other networks) instead of
  // leaving a bare "Probe timed out (N titles)" as the whole story. Freshness
  // and clearing live in the provider (30-min TTL — survives the ~28min
  // background sweep cadence; cleared on any success).
  probeNote() {
    try {
      const provider = getProvider();
      if (!provider || typeof provider.getLastSweepNote !== 'function') return null;
      return provider.getLastSweepNote();
    } catch { return null; }
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Anime detection — TMDB original_language ja + Animation genre
    // (same measured heuristic as CinebyRocks.js)
    let isAnime = false;
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
      const { gotScraping } = await import('got-scraping');
      assertPublicProbeEntry(url); // refusal → caught below → isAnime stays false (honest default)
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200) {
        const data = JSON.parse(r.body);
        isAnime = (data.original_language === 'ja') &&
          (data.genres || []).some((g) => g.id === 16);
      }
    } catch { /* best effort */ }

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        provider.getStreams({
          tmdbId: String(tmdbId.id),
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          year,
          imdbId: typeof id?.id === 'string' ? id.id : undefined,
          isAnime,
        }),
        new Promise((r) => setTimeout(() => r(null), 30000)),
      ]);
    } catch (e) {
      console.error(`[vidy] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Subtitle proxy-wrap (AniPm pattern): the vtt hosts are Referer-gated,
    // Stremio cannot send Referer on subtitle fetches → route through /proxy.
    let subProxyBase = null;
    try { subProxyBase = new URL('/proxy', new URL(ctx.hostUrl)); } catch { /* ship without subs */ }

    const enrichedStreams = streams.map((s) => {
      const cityLabel = s.name || 'Vidy';
      const audioLabel = s.audioLang || (isAnime ? 'Japanese' : 'English');
      const tracks = s.audioLang ? [s.audioLang] : [];

      const subtitles = [];
      if (subProxyBase && Array.isArray(s.subtitles)) {
        for (const t of s.subtitles) {
          if (!t?.url || typeof t.url !== 'string') continue;
          if (DEAD_SUB_HOSTS.test(t.url)) continue;
          if (subtitles.some((x) => x.lang.toLowerCase() === String(t.lang || '').toLowerCase())) continue;
          const u = new URL(subProxyBase.href);
          u.searchParams.set('url', t.url);
          u.searchParams.set('referer', VIDY_REFERER);
          subtitles.push({ id: String(t.id || t.lang || 'en').slice(0, 8), url: u.href, lang: String(t.lang || 'English') });
          if (subtitles.length >= 20) break;
        }
      }

      return {
        url: s.url,
        quality: s.quality || 'Auto',
        title: `[${cityLabel}] ${s.quality || 'Auto'} WEB-DL ${audioLabel} Audio`,
        name: cityLabel,
        headers: { Referer: VIDY_REFERER, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
        audioTracks: tracks.length > 0 ? tracks : undefined,
        subtitles: subtitles.length > 0 ? subtitles : undefined,
        _serverName: cityLabel,
      };
    });

    const baseCountryCodes = isAnime
      ? [CountryCode.multi, CountryCode.ja]
      : [CountryCode.multi, CountryCode.en];

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: baseCountryCodes,
      ctx,
    });

    // Per-card server identity (rules 34/35): stamp what the source knows.
    for (const r of results) {
      const matched = enrichedStreams.find((s) => s.url === (r.url?.href || r.url));
      if (matched?._serverName) r.meta.serverName = matched._serverName;
    }

    console.log(`[vidy] ${results.length} playable stream(s) across ${new Set(streams.map((s) => s.city)).size} server(s)`);
    return results;
  }
}
