// src/source/RogMovies.js
// rogmovies.autos — movies & TV with multi-quality direct links (up to 4K)
// (domain rotated .one → .im, Task 360; → .autos, Task 569)
//
// Uses the RogMovies scraper (src/nuvio/rogmovies.cjs, Task 254 port of the
// user-uploaded draft) which:
//   1. Searches via the site's Typesense API (ts-search.php?q=)
//   2. Parses quality headers (h5 movie / h3 series) + nexdrive buttons
//   3. Resolves nexdrive mirrors: legacy megaup/fastdl when present, and the
//      2026 VegaDrive bridge → gofile → DIRECT video URL via the shared
//      katdrama gofile guest flow
//
// Enriched metadata (buildStreamResults):
//   - height: 480/720/1080/2160 (from the quality header)
//   - bytes: from [12.7GB]-style size tags
//   - countryCodes: [multi, hi, en] (Hindi-English dual audio content)
//   - audioTracks: [Hindi, English] on dual-audio rows (sub+dub in-file)
// Subtitles: MKV-embedded + the universal subtitle engine's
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
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'rogmovies.cjs');

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[rogmovies] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

export class RogMovies extends Source {
  constructor(fetcher) {
    super();
    this.id = 'rogmovies';
    this.label = 'RogMovies';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // Task 569: .im 301s twice (.asia → .autos) — seeded straight to the
    // final origin (measured: identical ts-search contract + post pages).
    // Task 622: .autos is Render-dead (ETIMEDOUT) and the family now lands on
    // .beauty (measured live: same contract, GodFather found:1).
    this.baseUrl = 'https://rogmovies.beauty';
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
      // gofile guest flow can take ~10-20s cold (mint + wt + contents);
      // 34s budget mirrors the bollyflix-class wrappers (35s source cap)
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode, {
            // Task 255: gofile store finals need this origin for the
            // /proxy+accountToken-cookie wrap (the new store gate).
            hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
          }),
          { maxTotalMs: 34000, tag: 'rogmovies' },
        ),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 34500))),
      ]);
    } catch (e) {
      console.error(`[rogmovies] getStreams error: ${e?.message || e}`);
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
