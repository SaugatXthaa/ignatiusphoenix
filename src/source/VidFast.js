// src/source/VidFast.js
// vidfast.vc — embeddable video player with TMDB IDs
// Movie: /movie/{tmdbId}
// TV:    /tv/{tmdbId}/{season}/{episode}
//
// The vidfast.vc embed page is a Next.js React SPA — stream URLs are loaded
// client-side and can't be extracted server-side. We pass meta.vidking so the
// VidKing extractor resolves streams via speedracelight's TMDB-based API.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';

export class VidFast extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidfast';
    this.label = 'VidFast';
    // Task 637-r4 (owner: "fix it properly to return playable streams from
    // all sources"): MOVIE-ONLY — production-measured on 1.9.455/1.9.456
    // (GoT S1E1 + Frieren S1E1, R1+R2 each): for series/anime this source
    // shipped a bare vidfast.vc/tv/... EMBED card with NO meta.vidking (the
    // series vidking lane is disabled — the speedracelight API returns wrong
    // content for series, e.g. "Supergirl" for Jujutsu Kaisen requests, and
    // the encrypted opaque stream URLs give nothing to validate against),
    // so the extractor resolved it to EMPTY on every round: scrape=1,
    // delivered=0, zero series streams EVER — a wasted slot per series round
    // plus a false "productive" row in the debug timings. The Task-91
    // contentTypes law exists for exactly this shape ("movie-only sources
    // can never deliver on series — production-measured"). Series vidfast
    // would need a server-side vidfast.vc SPA extraction or a validated
    // vidking-tv lane — either is its own measured task; until then the
    // honest declaration keeps the slot free for productive sources.
    this.contentTypes = ['movie'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://vidfast.vc';
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const url = tmdbId.season
      ? new URL(`/tv/${tmdbId.id}/${tmdbId.season}/${tmdbId.episode}`, this.baseUrl)
      : new URL(`/movie/${tmdbId.id}`, this.baseUrl);

    // Only use VidKing/speedracelight fallback for MOVIES.
    // For series/anime, the speedracelight API returns wrong content
    // (e.g. "Supergirl" for Jujutsu Kaisen requests).
    const vidkingMeta = tmdbId.season ? null : {
      name,
      year,
      tmdbId: tmdbId.id,
    };

    return [{
      url,
      meta: {
        countryCodes: [CountryCode.multi],
        title,
        ...(vidkingMeta && { vidking: vidkingMeta }),
      },
    }];
  }
}
