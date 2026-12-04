// src/source/VidUp.js
// vidup.to — TMDB-based movie/TV/anime streams via the EncDecEndpoints
// protocol (Task 659). Movies + series (anime rides TMDB ids through the
// series lane — measured JUJUTSU KAISEN delivered; Frieren honest-empty).
//
// The scraper (src/nuvio/vidup.cjs) runs the measured 4-hop chain:
//   got-scraping page (CF TLS) → enc-dec.app enc-vidup ×2 → vidup POSTs →
//   dec-vidup → {url, tracks} per server, master-probed for honest heights
//   (measured ladder 2160p/1080p/720p/480p on moon.goldenkite.top) with the
//   REQUIRED Referer: https://vidup.to/ carried on cards (nuvioReferer —
//   goldenkite 403s without it) and subtitle tracks adopted verbatim.

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'vidup.cjs');

// Cache the scraper module — immutable, safe to cache (the VidLink pattern).
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[vidup] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

export class VidUp extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidup';
    this.label = 'VidUp';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://vidup.to';
    this.fetcher = fetcher;
    this.ttl = 5 * 60 * 1000; // 5min
    // Task 167 registration law: NuvioExtractor.supports() requires
    // meta.sourceId ∈ NUVIO_ROUTED_SOURCE_IDS. Without the declaration every
    // card dies at the extractor stage ("Source vidup returned N results" →
    // 0 delivered — measured live on the first boot). The Task-110
    // auto-registry flag is the documented self-declare path.
    this.usesNuvioExtractor = true; // cards route through NuvioExtractor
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
      streams = await Promise.race([
        mod.getStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 25000))),
      ]);
    } catch (e) {
      console.error(`[vidup] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    return buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi],
    });
  }
}
