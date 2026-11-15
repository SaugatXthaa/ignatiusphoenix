// src/source/KDramaIn.js
// k-drama.in — KatDrama's own TMDB-keyed drama/anime/movie site. Task 571.
//
// The lane rides the site's server grid (see src/nuvio/kdramain.cjs for the
// full measured evidence log): the VidSync shard family (the NEW resolvable
// provider the site embeds) + the FrameX API the site's framextv server
// fronts. Both resolve server-side to real HLS (playability measured to
// MPEG-TS bytes); every other server in the site's grid measured dead for
// datacenter transports (vidzee WASM, pvrplay rotating hosts, kisskh 403,
// modiplay auth wall, zxcstream undiscoverable) and ships NOTHING — zero
// playable URLs beats a dead card (Task-143 law).
//
// METADATA (the owner's "all enriched metadata as we fixed earlier … don't
// hardcode anything for formats"): heights come from the response's own
// quality rungs (Auto rung keeps its manifest-derived height via the meta
// probe), audio languages are the response's authoritative audioTracks
// (hi/en/ta/te/ja measured on Frieren — the sub/dub class), subtitles ride
// the API's subtitles[] channel (Stremio {id,url,lang}), and the provider
// name rides the card title. Nothing per-title is hardcoded.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'kdramain.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[kdramain] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('2160') || s.includes('4k')) return 2160;
  if (s.includes('1440')) return 1440;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  if (s.includes('360')) return 360;
  return undefined;
}

export class KDramaIn extends Source {
  constructor(fetcher) {
    super();
    this.id = 'kdramain';
    this.label = 'k-drama.in';
    this.contentTypes = ['movie', 'series'];
    // Site profile: the catalog is K/C/J-dramas + anime + their movies.
    // Per-card codes come from the response's real audioTracks (authoritative
    // — buildStreamResults overrides these defaults when audioTracks exist);
    // this default only backs cards that somehow bypass enrichment.
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://k-drama.in';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // Task-110 auto-registry: buildStreamResults stamps nuvioProvider meta;
    // NuvioExtractor only claims cards whose sourceId ∈ NUVIO_ROUTED_SOURCE_IDS
    // (the documented dexter registration-trap class — unclaimed cards are
    // silently dropped in the extractor stage). Headerless cards (the vidsync
    // CDNs measured 200 with no headers) route direct; any headered row rides
    // the meta the scraper attaches.
    this.usesNuvioExtractor = true;
  }

  async handleInternal(ctx, _type, id) {
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const mediaType = tmdbId.season ? 'series' : 'movie';

    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          title: name || '',
          hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
        }),
        new Promise((r) => setTimeout(() => r(null), 32000)),
      ]);
    } catch (e) {
      console.error(`[kdramain] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enriched = streams.map((s) => {
      const height = parseHeight(s.quality);
      // The upstream label carries the SERVER + AUDIO head ("Castle [Hindi ·
      // 720p]") — the per-audio server IS the site's grid; keep it whole.
      const label = String(s.label || '').replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim() || 'Server';
      const qualityLabel = height ? `${height}p` : (s.quality || 'Auto');
      const displayTitle = `[k-drama.in ${label}]`;
      return {
        url: s.url,
        quality: qualityLabel,
        title: displayTitle,
        name: `k-drama.in - ${label}`,
        headers: s.headers,
        audioTracks: s.audioTracks,
        subtitles: s.subtitles,
      };
    });

    return buildStreamResults({
      streams: enriched,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });
  }
}
