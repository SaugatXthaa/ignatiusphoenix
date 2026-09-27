// src/source/PurStream.js — PurStream — movies/series (anime rides TV path)
//
// French-multi streaming API (purstream.<tld>) with HLS masters carrying
// player-switchable FR/EN audio groups and quality names up to 4K. See
// src/nuvio/purstream.cjs for the reverse-engineered chain + sandbox
// verification evidence (Task 110).
//
// Cards: one per API source entry ("pulse | 1080p | MULTI"), highest quality
// first. Audio semantics honored in the title (VF = French dub, VOSTFR =
// original + FR subs, Multi = FR+EN groups). No external subtitle files come
// with this API — the multi-language SUBTITLE-file coverage is Castle's job;
// PurStream contributes multi-language AUDIO + up-to-4K HLS.
// Routing: masters answer 200 with any/no headers (verified) → direct play.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'purstream.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[purstream] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

export class PurStream extends Source {
  constructor(fetcher) {
    super();
    this.id = 'purstream';
    this.label = 'PurStream';
    this.contentTypes = ['movie', 'series']; // anime content rides the TV path (API isAnime)
    this.countryCodes = [CountryCode.multi, CountryCode.fr];
    this.baseUrl = 'https://purstream.club';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000;
    // Task 110 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '4K', 'Multi-Audio', 'Français'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const descriptor = { title: name, year, tmdbId: String(tmdbId.id) };

    let streams;
    try {
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 24000, tag: 'purstream' },
        ),
        new Promise(r => setTimeout(() => r(null), 25000)),
      ]);
    } catch (e) {
      console.error(`[purstream] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enrichedStreams = streams.map(s => ({
      url: s.url,
      quality: s.quality,
      title: s.title,
      name: s.name,
      ...(Array.isArray(s.audioTracks) && s.audioTracks.length > 0 && { audioTracks: s.audioTracks }),
      // No headers: verified referer-less 200 on the HLS masters → direct play
      _height: s._height,
      _isMultiAudio: s.isMultiAudio,
    }));

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    for (const r of results) {
      const matched = enrichedStreams.find(s => s.url === (r.url && r.url.href));
      if (!matched) continue;
      if (matched._height) r.meta.height = matched._height;
      if (matched._isMultiAudio) r.meta.isMultiAudio = true;
    }

    console.log(`[purstream] ${results.length} playable stream(s)`);
    return results;
  }
}
