// src/source/MoviesMod.js
// moviesmod (domain-tracked; 2026-12-07 Task 661: tracker canonical
// moviesmod.free, .ai.in 301s → CF-gated .meme) — movies & TV with
// multi-quality direct links (up to 4K)
//
// Uses the MoviesMod scraper (src/nuvio/moviesmod.cjs, Task 254 port of the
// user-uploaded draft against the measured 2026 chain) which:
//   1. Resolves the live domain from the phisher98 domains.json tracker
//   2. Searches via /search/{title} (latestPost article grid)
//   3. Parses h4 quality headers (480p→2160p, HEVC/10bit, dual-audio flags)
//   4. Resolves lockers server-side: modrefer base64 → driveseed direct
//      (Resume Cloud / Instant Download / Worker Bot), and the 2026
//      modpro → urlflix → gofile chain via the shared katdarma-resident
//      gofile guest flow — cards ship DIRECT playable URLs.
//
// Enriched metadata (buildStreamResults):
//   - height: 480/720/1080/2160, bytes from [3.2GB]-style tags
//   - countryCodes: [multi, hi, en]; audioTracks [Hindi, English] on
//     Dual Audio rows (anime sub+dub plays in-file)
// Subtitles: MKV-embedded (ESub) + the universal subtitle engine's
// (src/utils/subtitleProviders.js) per-language tracks.

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'moviesmod.cjs');

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[moviesmod] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

export class MoviesMod extends Source {
  constructor(fetcher) {
    super();
    this.id = 'moviesmod';
    this.label = 'MoviesMod';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // Task 661 (2026-12-07): .ai.in 301s → CF-gated .meme; tracker canonical
    // moviesmod.free measured live (search + posts, sandbox-verified).
    this.baseUrl = 'https://moviesmod.free';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      // locker chains (modpro → urlflix → gofile mint/wt/contents) can run
      // 20-30s cold; 34s budget mirrors the bollyflix-class wrappers
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode, {
            // Task 255: gofile store finals need this origin for the
            // /proxy+accountToken-cookie wrap (the new store gate).
            hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
          }),
          { maxTotalMs: 34000, tag: 'moviesmod' },
        ),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 34500))),
      ]);
    } catch (e) {
      console.error(`[moviesmod] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    return buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.hi, CountryCode.en],
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });
  }
}
