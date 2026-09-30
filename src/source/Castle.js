// src/source/Castle.js — Castle (com.external.castle) — movies/TV/anime
//
// Castle is a mobile streaming app backed by api.hlowb.com. Its API serves
// encrypted (AES-128-CBC, session-key) JSON with per-AUDIO-LANGUAGE tracks,
// real byte sizes, and external multi-language VTT subtitle files — see
// src/nuvio/castle.cjs for the full reverse-engineered chain and the sandbox
// playability evidence (Task 110).
//
// Cards: one shared-audio card + up to 3 per-language cards (e.g. [Tamil],
// [OST]) where individual language videos exist, highest non-premium
// resolution each (ceiling FHD 1080p), highest quality first.
// Subtitles: the union of every response's subtitle tracks (EN + more per
// title) attaches to ALL cards — multi-language subtitle FILES (Stremio
// fetches them directly; verified 200 with no special headers).
// Routing: master playlists + segments answer with ANY headers (verified) →
// direct play, no /proxy hop. 'castle' must be registered for NuvioExtractor
// routing (meta.nuvioProvider streams match no other extractor) — done via
// the source-declared `usesNuvioExtractor` flag in createSources (Task 110
// auto-sync: adding a source with the flag now self-registers everywhere).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'castle.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[castle] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

function parseHeight(q) {
  if (!q) return undefined;
  const m = String(q).match(/(\d{3,4})\s*p/i);
  return m ? parseInt(m[1], 10) : undefined;
}

export class Castle extends Source {
  constructor(fetcher) {
    super();
    this.id = 'castle';
    this.label = 'Castle';
    this.contentTypes = ['movie', 'series']; // anime rides the TV path via TMDB
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://api.hlowb.com';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000;
    // Task 110 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;  // nuvioProvider-meta cards need an extractor
    this.tags = ['HLS', 'Multi-Audio', 'Subtitles', '1080p', 'Anime'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // Task 143: keyword sharpens Castle's loose search. For MOVIES the year
    // disambiguates (the site's index holds many franchise entries — searching
    // the bare title of "Demon Slayer: Kimetsu no Yaiba Infinity Castle" also
    // returns the TV-series rows; the year keeps the movie ranked first). For
    // TV the bare name is correct (season rows don't carry the year).
    const descriptor = {
      title: name,
      year,
      keyword: isTv ? String(name) : `${name} ${year || ''}`.trim(),
    };

    let streams;
    try {
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 26000, tag: 'castle' },
        ),
        new Promise(r => setTimeout(() => r(null), 27000)),
      ]);
    } catch (e) {
      console.error(`[castle] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const seen = new Set();
    const directStreams = streams.filter(s => {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) return false;
      if (seen.has(s.url)) return false; // per-language refetches can repeat a URL
      seen.add(s.url);
      return true;
    });
    if (directStreams.length === 0) return [];

    const enrichedStreams = directStreams.map(s => {
      const height = parseHeight(s.quality) || 720;
      const langLabel = (s.name || '').match(/\[([^\]]+)\]/)?.[1] || '';
      const subs = Array.isArray(s.subtitles)
        ? s.subtitles.filter(sub => sub && typeof sub.url === 'string' && sub.url.startsWith('http'))
            .map(sub => ({ id: sub.id || 'en', url: sub.url, lang: sub.lang || 'English' }))
        : [];

      return {
        url: s.url,
        quality: s.quality || `${height}p`,
        title: `${s.title || title}${langLabel ? ` · ${langLabel} audio` : ''}`,
        name: s.name || 'Castle',
        size: s.size,
        // Multi-language subtitle FILES ride on every card
        ...(subs.length > 0 && { subtitles: subs }),
        ...(Array.isArray(s.audioTracks) && s.audioTracks.length > 0 && { audioTracks: s.audioTracks }),
        // No headers: Castle CDNs answer 200 with any/no headers (verified) —
        // direct play, player follows the auth_key'd playlist as-is.
        // directPreferred skips the resolver's generic img1\. needsProxy hop
        // (that pattern exists for RiveStream's connection-reset Citadel —
        // same hostname shape, different behavior).
        directPreferred: true,
        _height: height,
        _langLabel: langLabel,
      };
    });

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
      if (matched._langLabel) r.meta.serverName = matched._langLabel;
      // mark per-language cards so the formatter/preview shows the audio tier
      if (matched.subtitles) r.meta.subtitles = matched.subtitles;
      r.meta.isMultiAudio = true;
    }

    console.log(`[castle] ${results.length} playable stream(s)`);
    return results;
  }
}
