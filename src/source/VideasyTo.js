// src/source/VideasyTo.js
// videasy.to — movies and TV series with direct playable HLS/MP4 streams (up to 4K)
//
// Task 258 REWRITE (2026-10-13): the speedracelight backend is dead at the
// edge (502 every transport/egress — measured; filmu's own videasy pool ALSO
// 407s on the speedracelight seed, confirming upstream-wide death), and the
// old Playwright browser-context design is gone with it. Revived via filmu's
// videasy aggregator (showbox.filmu.in/scrape/Videasy/... with filmu's
// x-api-key) — the same backend as 'videasy', distinct source label; cards
// carry the provider's REQUIRED vidy.st Origin/Referer headers (bare requests
// 403; with them the paleoak master returns #EXTM3U). Full trail in
// src/nuvio/filmu.cjs.
//
// HISTORICAL (dead backend): Playwright headless loaded player.videasy.to
// and called the speedracelight providers' get() in the browser context
// (Yoru | Cypher | Breach | Neon | Vyse | Killjoy | Fade | Omen | Raze).

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'filmu.cjs');
const require_ = createRequire(import.meta.url);

// Cache the scraper module — plain CJS, no side effects
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[videasyto] failed to load scraper: ${e?.message || e}`);
  }
  return _scraperMod;
}

// Map quality string to height integer
function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('4k') || s.includes('2160')) return 2160;
  if (s.includes('1440')) return 1440;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  if (s.includes('360')) return 360;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

export class VideasyTo extends Source {
  constructor(fetcher) {
    super();
    this.id = 'videasyto';
    this.label = 'Videasy.to';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://player.videasy.to';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Task 258: filmu videasy-scrape backend (same chain as 'videasy'; the
    // srlSeed down-cache is gone with the dead speedracelight backend).
    const mod = getScraperModule();
    if (!mod || typeof mod.getVideasyStreams !== 'function') {
      console.error('[videasyto] scraper module not loaded or missing getVideasyStreams export');
      return [];
    }

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const preloaded = { title: name, year: year ? String(year) : '' };
    let streams;
    try {
      streams = await Promise.race([
        mod.getVideasyStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null, preloaded),
        new Promise(r => setTimeout(() => r(null), 32000)),
      ]);
    } catch (e) {
      console.error(`[videasyto] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) {
      return [];
    }

    // Enrich streams with parsed height for buildStreamResults
    const enrichedStreams = streams.map(s => {
      // The scraper returns _is4k flag and quality string — map to height
      let height = parseHeight(s.quality);
      if (!height && s._is4k) height = 2160;
      if (!height) height = 1080; // default

      return {
        ...s,
        // Normalize quality to height+p format for buildStreamResults
        quality: height + 'p',
        // Keep the original type for format detection
        // headers: {} (no Referer needed — direct playable)
        headers: s.headers || {},
      };
    });

    return buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });
  }
}
