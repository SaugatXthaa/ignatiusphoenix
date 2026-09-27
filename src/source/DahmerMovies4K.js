// src/source/DahmerMovies4K.js — DahmerMovies-4K — movies/series direct MKV
//
// Open-directory source (a.111477.xyz) with 2160p BluRay MKVs (DV/HDR10,
// multi-audio) and 1080p WEB-DL tiers. See src/nuvio/dahmermovies.cjs for the
// reverse-engineered layout + Task 110 egress analysis:
//   - Directory listing is OPEN from datacenter IPs (verified 200);
//   - File delivery 307s to p.111477.xyz/bulk?u=… which CF-challenges
//     DATACENTER IPs but is the standard on-device flow for the upstream
//     Nuvio provider (residential player IPs typically pass managed
//     challenges). Cards therefore ship DIRECT original URLs — no /proxy
//     (a server-side proxy would 403 on the challenge), no baked headers —
//     and the file hosts are GATED_HOST members so the server-side liveness
//     gate returns 'unknown' instead of 'dead' for the challenge page
//     (Task 44 workers.dev precedent).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'dahmermovies.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[dahmermovies4k] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

export class DahmerMovies4K extends Source {
  constructor(fetcher) {
    super();
    this.id = 'dahmermovies4k';
    this.label = 'DahmerMovies 4K';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://a.111477.xyz';
    this.fetcher = fetcher;
    this.ttl = 60 * 60 * 1000; // directory listings are stable
    // Task 110 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;
    this.gatedHosts = ['111477.xyz']; // CF-challenged for datacenter egress
    this.tags = ['Direct', '4K', '1080p', 'Multi-Audio'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const descriptor = { title: name, year };

    let streams;
    try {
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 20000, tag: 'dahmermovies4k' },
        ),
        new Promise(r => setTimeout(() => r(null), 21000)),
      ]);
    } catch (e) {
      console.error(`[dahmermovies4k] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enrichedStreams = streams.map(s => ({
      url: s.url,
      quality: s.quality,
      title: s.title,
      name: s.name,
      size: s.size,
      // Deliberately NO headers (see class doc) — direct play with the
      // player's own fingerprint following the redirect chain.
      _height: s._height,
      _meta: s._meta || {},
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
      const m = matched._meta || {};
      if (m.sourceType) r.meta.sourceType = m.sourceType;
      if (m.codec) r.meta.codec = m.codec;
      if (m.hdr) r.meta.hdr = m.hdr;
      if (m.releaseGroup) r.meta.releaseGroup = m.releaseGroup;
      if (m.multiAudio) r.meta.isMultiAudio = true;
    }

    console.log(`[dahmermovies4k] ${results.length} playable stream(s)`);
    return results;
  }
}
