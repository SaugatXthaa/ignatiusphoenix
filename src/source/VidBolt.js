// src/source/VidBolt.js — vidbolt.xyz (Task 596)
//
// Owner directive: "also add these new source and make it work and get
// playable streams upto 4k with correct and enriched metadata … with
// subtitles … get all streams from all the servers and providers" + the
// uploaded reference implementation (upload/vidbolt.js).
//
// MEASURED (2026-11-19): multi-server resolve (default/orion + callisto
// + quantum + vega + quasar), real bytes verified per lane
// (src/nuvio/vidbolt.cjs header for the full evidence). callisto is the
// multi-language lane (8 language faces measured incl. anime sub/dub); orion
// carries native EXT-X-MEDIA subtitle/audio groups; the universal subtitle
// engine merges its own set into every card as with the other sources.
//
// ROUTING (NuvioExtractor law):
//   orion  (img.rousav.tech/…index.m3u8) — headerless-verified → direct HLS.
//   callisto (dash-hls-bridge…workers.dev) — headers carried → /proxy with
//     referer + forceHls=1 (the proxy injects the full UA the bridge relays
//     to the sacdn CDN; the whole tree rides the rewrite — cross-device).
//   quantum (proxy.vidbolt.xyz/m/…) — headers carried → same /proxy path.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
// Task 390 egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'vidbolt.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[vidbolt] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

export class VidBolt extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidbolt';
    this.label = 'VidBolt';
    this.contentTypes = ['movie', 'series'];
    // Per-card language faces ride the release text (§10) — the default face
    // stays honest 'multi' (callisto serves every language measured).
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://vidbolt.xyz';
    this.fetcher = fetcher;
    // quantum URLs 401 "invalid or expired" minutes after mint (measured) —
    // keep the card cache inside the shortest URL lifetime.
    this.ttl = 5 * 60 * 1000;
    // Cards route through NuvioExtractor (nuvioProvider meta → direct/proxy
    // by the flags the provider sets). Registration trap class — required
    // for the cards to survive the extractor stage.
    this.usesNuvioExtractor = true;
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
      // Task 55 budget law: one empty-retry only when the first attempt was
      // fast — the provider is deadline-bounded internally (9s), so the retry
      // budget stays inside the /stream response window under the 82-source
      // storm (the first wire run measured late-landing results = 0 cards).
      streams = await withRetryOnEmpty(
        () => mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          // desiflix-style net adapter: route the provider's GETs through the
          // addon Fetcher (family:4, node-level timeout, got-scraping CF fallback).
          net: {
            getText: async (url, opts = {}) => {
              try {
                assertPublicProbeEntry(url);
                const r = await this.fetcher.fetchWithTimeout(ctx, new URL(url), {
                  timeout: Math.min(opts.timeoutMs || 4500, 5000),
                  headers: opts.headers || {},
                });
                assertPublicFinalHopUrl(r && r.url);
                return String(r.data || '');
              } catch (e) {
                if (e?.statusCode) return '';
                return '';
              }
            },
          },
        }),
        { maxTotalMs: 10000, tag: 'vidbolt' },
      );
    } catch (e) {
      console.error(`[vidbolt] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    return buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });
  }
}
