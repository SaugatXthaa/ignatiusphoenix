// src/source/ToonWorld4All.js
// toonworld4all.me — toon/anime movies & series in multi-audio Hindi dubs
//
// Uses the ToonWorld4All scraper (src/nuvio/toonworld4all.cjs, Task 275 port
// of the user-uploaded draft against the measured 2026 chain) which:
//   1. Resolves the TMDB title/year itself (numeric id, moviesmod pattern)
//   2. Searches via /?s=<title> with got-scraping (plain fetch 403s —
//      measured 5630b challenge body; got-scraping passes, article grid OK)
//   3. Scores article candidates (word coverage + prefix + year + season)
//   4. Post → archive.toonworld4all.me links matched by season/episode slug
//   5. Archive __PROPS__ encodes → AES-CTR redirect decrypt → destinations:
//        gdflix.dev/file/…   → _hubPage card (HubExtractor gdflix flow)
//        hubcloud.ist/drive/… → _hubPage card (HubCloud buttons)
//      (hubcloud /video/ generator = measured "404 !", filepress = CF 403,
//       mega.nz = no extractor — all three skipped honestly in the scraper)
//
// Enriched metadata (buildStreamResults):
//   - height from the encode codec (480p/720p/1080p/4K), bytes from
//     readable.size ("169.33 MB")
//   - audioTracks parsed from the post title ([Hindi-Eng-Jap] …) — cards
//     carry per-stream audio languages + flag country codes
//
// Downstream: NuvioExtractor returns [] on HUB_HOST_PATTERN hosts → the
// registry hands the page cards to HubExtractor (Task 41/51/199 path) which
// resolves them server-side into direct-file cards. Registration requirement
// met via this.usesNuvioExtractor = true (Task 110 auto-registry).

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, parseHeight, parseSize, withRetryOnEmpty } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'toonworld4all.cjs');

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[toonworld4all] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

export class ToonWorld4All extends Source {
  constructor(fetcher) {
    super();
    this.id = 'toonworld4all';
    this.label = 'ToonWorld4All';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    this.baseUrl = 'https://toonworld4all.me';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
    // Task 110 auto-registry: cards route through NuvioExtractor (which
    // bounces HUB_HOST_PATTERN hosts to HubExtractor downstream).
    this.usesNuvioExtractor = true;
    // Configure-UI classification + tag-driven presets (Task 136):
    // anime/toon content, Hindi multi-audio dubs.
    this.tags = ['Anime', 'Hindi', 'Multi'];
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
      // archive-page chains (search → post → archive → decrypt) can run
      // ~10-20s cold; 34s budget mirrors the moviesmod/katdrama wrappers
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode),
          { maxTotalMs: 34000, tag: 'toonworld4all' },
        ),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 34500))),
      ]);
    } catch (e) {
      console.error(`[toonworld4all] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enriched = streams.map((s) => {
      const height = parseHeight(s.quality) || 720;
      const size = parseSize(s.size);
      return {
        url: s.url,
        quality: height + 'p',
        title: `[ToonWorld4All ${s.quality || height + 'p'} Multi-Dub]${s.size ? ` ${s.size}` : ''}`,
        name: 'ToonWorld4All - ' + (s.quality || height + 'p'),
        ...(size && { size }),
        ...(Array.isArray(s.audioTracks) && s.audioTracks.length > 0 && { audioTracks: s.audioTracks }),
      };
    });

    const results = buildStreamResults({
      streams: enriched,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    console.log(`[toonworld4all] ${results.length} card(s) (${mediaType})`);
    return results;
  }
}
