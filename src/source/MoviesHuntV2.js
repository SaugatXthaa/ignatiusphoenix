// src/source/MoviesHuntV2.js
// movieshunt — movies/TV/anime with direct download links (up to 4K)
//
// REVIVED Task 410 (2026-10-31) on new4.movieshunt.website per user request
// ("Check this is the new site for movieshunt… Only add if it works") — the
// upstream was VERIFIED LIVE FIRST (lookup.php contract, abhilinks →
// hubcloud.ist → 206-verified R2 4K finals, anime season packs). Removed
// Task 408 when new3 died; full revival trail in src/nuvio/movieshunt_v2.cjs.
//
// Uses the all-in-one scraper (src/nuvio/movieshunt_v2.cjs) which:
//   1. Searches via /lookup.php (JSON) with legacy ?s= fallback
//   2. Finds abhilinks.site/archives/{id} links with quality labels
//   3. Resolves abhilinks → hubcloud.ist/drive/{id} + gdflix.vip/file/{id}
//   4. Resolves hubcloud → gamerxyt.com → R2 presigned direct (206-verified)
//      or GDrive (lh3.googleusercontent.com)
//   5. Resolves gdflix → *.indexserver.site (static anchors only — the
//      2026-10-31 Turnstile "Generate" flow is not server-scrapable)
//
// METADATA (Task 39): the scraper returns REAL quality/size/codec/sourceType/
// audio parsed from the site's own post title and archive headers. Unknown
// fields are omitted — the old wrapper fabricated "WEB-DL x264 Hindi-English"
// for every stream (codec guessed from height, audio hardcoded), which
// enrichedMeta then adopted as truth. Nothing is invented here anymore.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import bytes from 'bytes';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, parseSize, withRetryOnEmpty } from './nuvioHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'movieshunt_v2.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[movieshunt-v2] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('2160') || s.includes('4k')) return 2160;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

export class MoviesHuntV2 extends Source {
  constructor(fetcher) {
    super();
    this.id = 'movieshuntv2';
    this.label = 'MoviesHunt';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // 2026-10-31 Task 410: EIGHTH hop — new4.movieshunt.website verified live
    // (lookup.php + abhilinks → hubcloud.ist → R2 4K finals).
    this.baseUrl = 'https://new4.movieshunt.website';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // Task 59: inject the addon Fetcher as primary transport (Task 57
    // hdhub4u_v2 pattern) — https.request family:4 with built-in got-scraping
    // fallback on 403/CF; cuts chain CPU cost on Render 0.1 CPU.
    if (typeof mod.setTransport === 'function') mod.setTransport(this.fetcher);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      // Task 53b: outer 32s race REMOVED. A fired race resolves null and the
      // wrapper discards the eventual scraper result — isolated GoT S1E1 run
      // measured the season-filtered 4-link chain at 32.5s (mega-pack page +
      // hubcloud/gdflix resolves), so EVERY request lost the chain at the
      // finish line and the per-source cache stayed empty (user-visible:
      // "movies hunt not showing"). The resolver's 45s ceiling (Task 53b
      // timeout alignment to the true original repo) now bounds the slot; the
      // un-capped promise completes in background and caches via
      // Source.handle — Task 49 / 48-fix6 pattern (4khdhub, uhdmovies;
      // production-proven).
      streams = await withRetryOnEmpty(() => mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null), { maxTotalMs: 36000, tag: 'movieshuntv2' });
    } catch (e) {
      console.error(`[movieshunt-v2] error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Real values only — unknown fields stay out of the title so enrichMeta
    // can't adopt fabricated specs as truth (Task 39).
    const enrichedStreams = streams.map(s => {
      const height = parseHeight(s.quality);
      const isHls = (s.url || '').includes('.m3u8');

      const specParts = [];
      if (height) specParts.push(height + 'p');
      if (s.sourceType) specParts.push(s.sourceType);
      if (s.codec) specParts.push(s.codec);
      if (s.bitDepth) specParts.push(s.bitDepth);
      if (s.audio) specParts.push(s.audio);
      const spec = specParts.length > 0 ? `[MoviesHunt ${specParts.join(' ')}]` : '[MoviesHunt]';

      const fileSize = parseSize(s.size);

      return {
        url: s.url,
        quality: height ? height + 'p' : (s.quality && s.quality !== '?' ? s.quality : undefined),
        title: spec,
        name: 'MoviesHunt - ' + ((s.quality && s.quality !== '?') ? s.quality : (height ? height + 'p' : 'Download')),
        size: fileSize ? bytes(fileSize) : undefined,
        _fileSize: fileSize,
        _sourceType: s.sourceType || undefined,
        _codec: s.codec || undefined,
        _bitDepth: s.bitDepth || undefined,
        _isHls: isHls,
      };
    });

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    // Attach the scraper's REAL fields to meta so the card's spec line,
    // size line and audio flags show site-parsed values (VegaMovies pattern).
    for (const r of results) {
      const matched = enrichedStreams.find(s => s.url === r.url.href);
      if (!matched) continue;
      if (matched._sourceType) r.meta.sourceType = matched._sourceType;
      if (matched._codec) r.meta.codec = matched._codec;
      if (matched._bitDepth) r.meta.bitDepth = matched._bitDepth;
      if (matched._fileSize) r.meta.bytes = matched._fileSize;
    }

    return results;
  }
}
