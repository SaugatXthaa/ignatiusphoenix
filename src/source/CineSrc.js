// src/source/CineSrc.js — cinesrc.st sealed-challenge source (Task 619).
//
// Owner order: "Do the vidrock and cinesrc seal-port … Only add if it works …
// don't guess … verify in production as a user." CineSrc measured ALIVE and
// un-gated from the Render egress (the vidrock.net /api lane is the documented
// CF-managed-challenge class and was NOT ported — see the worklog).
//
// The full chain runs server-side in src/nuvio/cinesrc.cjs: bootstrap →
// stage-1 attestation (the site's own ac client) → parallel SHA-256 pack PoW
// (the site's own donut workers) → single-use stream ticket → ticket decrypt
// → open master.m3u8. The master CDN is measured open (no Referer gate);
// child/segment names cloak as .jpg/.png with image/* content-types but parse
// as HLS/fMP4 (the vivarium cloak class) — the embed's own hls.js plays the
// raw CDN, so cards raw-ship (the Task-617 anipm law).
//
// Honest-zero posture: upstream "no_streams" verdicts (per title/provider —
// measured live for e.g. Breaking Bad/GoT on nebula) skip the lane, never a
// fabricated card. Challenge-invalid rounds retry once (the client's own
// behavior), then the lane honestly yields nothing.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);

let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/cinesrc.cjs'); }
  catch (e) {
    console.error(`[cinesrc] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

// The whole resolve (discovery + 2 challenge rounds in parallel) is bounded —
// this outer guard mirrors Vivarium/Kadar's shape.
const HANDLE_GUARD_MS = 35000;

export class CineSrc extends Source {
  constructor(fetcher) {
    super();
    this.id = 'cinesrc';
    this.label = 'CineSrc';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://cinesrc.st';
    this.tags = ['HLS', '1080p', 'Fast'];
    this.fetcher = fetcher;
    // Master URLs are stable per title+provider (measured byte-identical
    // across sessions and egresses — the CDN uuid is per-content); tickets
    // are 90s but only gate DISCOVERY, not playback. 90 minutes keeps a
    // shipped master inside any plausible rotation; empty results are never
    // cached by the base.
    this.ttl = 90 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    let lanes;
    try {
      lanes = await Promise.race([
        provider.getStreams({
          tmdb: String(tmdbId.id),
          type: tmdbId.season ? 'series' : 'movie',
          season: tmdbId.season || null,
          episode: tmdbId.episode || null,
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, HANDLE_GUARD_MS))),
      ]);
    } catch (e) {
      console.error(`[cinesrc] resolve error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(lanes) || lanes.length === 0) return [];

    const results = [];
    const seen = new Set();
    for (const lane of lanes) {
      if (!lane || !lane.master) continue;
      let url;
      try { url = new URL(lane.master); } catch { continue; }
      if (!/^https?:$/.test(url.protocol)) continue;
      if (seen.has(url.href)) continue;
      seen.add(url.href);

      const meta = {
        countryCodes: [CountryCode.multi],
        title: `${title} · ${this.label} · ${lane.name || lane.provider || 'lane'}`,
        sourceId: this.id,
        sourceLabel: this.label,
        // Real ladder value harvested from the same bounded validation read
        // (never guessed); the Task-137 meta probe fills anything missing
        // (fill-only).
        ...(lane.height ? { height: lane.height } : {}),
      };
      results.push({ url, format: Format.hls, meta });
    }

    console.log(`[cinesrc] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
