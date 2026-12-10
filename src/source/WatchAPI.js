// src/source/WatchAPI.js
// watchapi — Task 666 (2026-12-10): the Watchout2025/api static catalog as a
// source. bigbang (darkbright6.top multi-audio HLS, measured 4K) + orion
// (rousav.tech HLS with embedded subtitle groups) + the measured-live subset
// of the hls family (cloudfront shaka masters + rumble direct MP4s), keyed by
// TMDB id via raw.githubusercontent fetch-at-resolve (126ms/leg from Render).
// Movie subtitles ride the repo's own English SRT lane.
// Every host was verified live from BOTH egresses before shipping; the
// febbox-token CDN class (imostatic/bigo), embed-only and junk-rotating hosts
// never ship (see src/nuvio/watchapi.cjs header for the measured census).

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, filterDeadStreams } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'watchapi.cjs');

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[watchapi] failed to load scraper: ${e?.message || e}`);
  }
  return _scraperMod;
}

export class WatchAPI extends Source {
  constructor(fetcher) {
    super();
    this.id = 'watchapi';
    this.label = 'WatchAPI';
    this.contentTypes = ['movie', 'series'];
    // catalog carries multi-language audio groups (Eng/Hindi/Tamil/Korean/
    // Chinese/Es/Pt/Filipino/German/Japanese) — per-card audioTracks override.
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://raw.githubusercontent.com/Watchout2025/api/main';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000; // static catalog — 30min local memo
    this.domainKey = 'nuvio_watchapi';
    this.tags = ['HLS', '4K', 'Multi-Audio'];
  }

  async handleInternal(ctx, _type, id) {
    const _t0 = Date.now(); // Task 322: gate budget anchor (35s resolver cap)
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') {
      console.error('[watchapi] scraper module not loaded or missing getStreams export');
      return [];
    }

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    // Static catalog + one master read per URL — measured ≈1-2s total. The
    // 20s guard is generous headroom; the source should rarely approach it.
    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 20000))),
      ]);
    } catch (e) {
      console.error(`[watchapi] getStreams error: ${e?.message || e}`);
      streams = null;
    }

    if (!Array.isArray(streams)) return [];

    // Ship-time liveness gate (Task 322 contract): Range-probe each URL and
    // drop definitive deaths (4xx/5xx/HTML gate). 401/403/429 are NOT proof
    // of death (datacenter egress ≠ player verdict — Task 38/71 doctrine);
    // network errors/timeouts KEEP. The raw.githubusercontent catalog leg is
    // re-read by the scraper on every resolve, so a repo file that vanished
    // yields zero candidates upstream of this gate — no stale cards.
    const live = await filterDeadStreams(streams, {
      timeoutMs: Math.max(600, Math.min(3000, Math.floor((34500 - (Date.now() - _t0)) / 4.5))),
      budgetMs: 34500 - (Date.now() - _t0),
      dropOnNetworkError: false,
      ipClassStatuses: [401, 403, 429],
    });
    if (live.length === 0) {
      console.log('[watchapi] all stream(s) failed the liveness gate — honest zero');
      return [];
    }

    return buildStreamResults({
      streams: live,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });
  }
}
