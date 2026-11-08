// src/source/Vidly.js
// vidly.pro — movies/TV/anime via the sealed multi-server embed stack
// (Task 452, owner: "add this new source make it work and return direct
// playable streams upto 4k streams if available … also has animes make sure
// to get both sub, dub, hard/soft sub … return all servers and providers …
// Only add if it works … verify in production").
//
// MEASURED SCOPE (evidence trail in src/nuvio/vidly.cjs header + the
// scripts/vidly_*.mjs probes — nothing below is guessed):
//   - servers: movie/TV = Edge (singularity/evion), Prism, Flux, Pulse, Volt,
//     Nimbus, Citadel (7 measured); anime = Katana Sub/Dub/Multi, Ronin,
//     Shogun, Ninja (6 measured) — all fan out through the player's own
//     provider-switch API and ship ALONGSIDE each other (all servers posture).
//   - audio: Edge-family trees carry EXT-X-MEDIA multi-audio groups in-tree
//     (GoT measured Hindi/Telugu/English/Tamil/Kannada); language-tagged
//     Citadel/Prism rows label their audio on the card; anime dub rides the
//     Katana Dub / Ronin dub servers.
//   - subtitles: soft subs — sidecar WebVTT tracks (anime: up to 5 langs
//     measured; Prism: up to 18) ship direct on the card; Edge trees embed
//     their subtitle group in-tree (rewritten through /proxy with subsan).
//     No hardsub variant exists upstream — that face of the request maps to
//     the sub/dub server split, honestly labeled.
//   - quality: 360p-1080p ladders measured on every probed title; NO 2160p
//     anywhere → the source never claims 4K (labels derive from the sealed
//     quality field; 4K would map honestly if a master ever lists it).
//   - headers: *.rousav.tech trees are Referer-gated (403/preview without
//     `Referer: https://vidly.pro/`) → cards carry nuvioReferer and ride
//     /proxy whole-tree injection (the Vidy pattern); streamrip.fun /
//     workers.dev hosts are headerless-direct (Referer FORBIDDEN on
//     streamrip — the inverted gate) and ship as direct playable URLs.
//   - every card's master is validated server-side before shipping (dead
//     windows drop; the addon's refresh-to-converge posture re-validates).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { createRequire } from 'module';
// Task 390 (audit-cf-run1 pattern, same as Vidy.js): entry+final-hop egress
// policy on the TMDB anime-detection rung.
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const require_ = createRequire(import.meta.url);
let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/vidly.cjs'); }
  catch (e) {
    console.error(`[vidly] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

export class Vidly extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidly';
    this.label = 'Vidly';
    // Anime series resolve through the SAME TMDB routes (measured: the /tv
    // route serves AoT/One Piece) — NOT animeOnly; the /anime Katana leg is
    // a bonus on top.
    this.contentTypes = ['movie', 'series'];
    // Measured languages: EN mainstream; JA audio on the anime leg; the Edge
    // trees carry up to 5 audio languages (multi) in-tree.
    this.countryCodes = [CountryCode.multi, CountryCode.en, CountryCode.ja];
    this.baseUrl = 'https://vidly.pro';
    this.fetcher = fetcher;
    // Stream tokens are page-fresh; the provider caches resolutions 3min —
    // the source re-resolves well inside that window on binge rounds.
    this.ttl = 5 * 60 * 1000;
    // Task 110 capability auto-registration (sourceRegistry.cjs):
    this.usesNuvioExtractor = true;   // rousav cards → /proxy referer routing
    this.tags = ['HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Anime'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Warm-pass guard: the cache-keeper may re-run a source without a usable
    // id (measured: one upstream 404 for movie/undefined per warm pass) — an
    // id-less run must not dial upstream at all.
    if (!tmdbId || !tmdbId.id) return [];
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Anime detection — TMDB original_language ja + Animation genre
    // (the same measured heuristic as CinebyRocks.js / Vidy.js).
    let isAnime = false;
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
      const { gotScraping } = await import('got-scraping');
      assertPublicProbeEntry(url);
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
    } catch { /* best effort — honest default stays false */ }

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'series' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        provider.getStreams({
          tmdbId: String(tmdbId.id),
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          isAnime,
        }),
        new Promise((r) => setTimeout(() => r(null), 30000)),
      ]);
    } catch (e) {
      console.error(`[vidly] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enrichedStreams = streams.map((s) => {
      const serverName = s.name || 'Vidly';
      const audioLabel = (s.audioTracks && s.audioTracks.length) ? `${s.audioTracks.length} Audio` : '';
      const headers = {};
      // Only the measured Referer-gated hosts carry headers — the streamrip
      // family FORBIDS Referer (inverted gate) and must ship headerless.
      if (provider.hostNeedsReferer(s.url)) headers['Referer'] = provider.REFERER;
      return {
        url: s.url,
        quality: s.quality || 'Auto',
        title: `[${serverName}] ${s.quality || 'Auto'} ${audioLabel ? `${audioLabel} ` : ''}HLS`.trim(),
        name: serverName,
        headers: Object.keys(headers).length ? headers : undefined,
        audioTracks: (s.audioTracks && s.audioTracks.length) ? s.audioTracks : undefined,
        subtitles: (s.subtitles && s.subtitles.length) ? s.subtitles : undefined,
        _serverName: serverName,
      };
    });

    const baseCountryCodes = isAnime
      ? [CountryCode.multi, CountryCode.ja, CountryCode.en]
      : [CountryCode.multi, CountryCode.en];

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: baseCountryCodes,
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    // Per-card server identity (rules 34/35): stamp what the source knows.
    for (const r of results) {
      const matched = enrichedStreams.find((s) => s.url === (r.url?.href || r.url));
      if (matched?._serverName) r.meta.serverName = matched._serverName;
    }

    console.log(`[vidly] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
