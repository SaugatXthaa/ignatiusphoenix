// src/source/VavooVod.js
// Task 380 — Vavoo VOD (vavoo.to mirror family) — German movies + series
// via the MediaHubMX API, ported from the user-supplied TypeScript draft
// (Sources.zip, webstreamr-family). FAITHFUL port; only the getTmdbId arg
// order (fetcher, ctx, …) is adapted. This is the one draft source that
// needs NO scraping: a single JSON POST keyed by TMDB id returns direct
// source entries (type:'url') which are already playable.
//
// Mirror failover: all candidates expose the same MediaHubMX API; the last
// successful mirror is preferred for 15min (VAVOO_VOD_MIRROR_FAILOVER_V1).
// German-language entries only (languages allow-list), deduped by URL.
//
// The draft's priority=2 is deliberately NOT ported — this repo sorts cards
// by meta.priority DESC and 71 existing sources sit at 0; a nonzero value
// would distort the global ordering (behavior-neutral integration).

import { CountryCode } from '../types.js';
import { getTmdbId } from '../utils/index.js';
import { Source } from './Source.js';

export class VavooVod extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vavoovod';
    this.label = 'Vavoo VOD';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.de];
    this.baseUrl = 'https://vavoo.to';
    this.tags = ['Direct', 'Regional'];
    this.domainKey = 'vavoovod';
    this.ttl = 21600000; // 6h — mirrors change less often than scrapers

    // VAVOO_VOD_MIRROR_FAILOVER_V1 — vavoo.ip is intentionally excluded
    // (does not resolve in DNS).
    this.candidates = [
      'https://vavoo.to',
      'https://vavoo.top',
      'https://vavoo.net',
      'https://kool.to',
    ];

    this.activeMirrorCache = undefined; // { baseUrl, ts }
    this.activeMirrorTtl = 15 * 60 * 1000;
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);

    if (type === 'series' && (!tmdbId.season || !tmdbId.episode)) {
      return [];
    }

    const payload = {
      language: 'de',
      region: 'DE',
      type,
      ids: {
        tmdb_id: String(tmdbId.id),
      },
      name: '',
    };

    if (type === 'series') {
      payload.episode = {
        ids: {},
        season: tmdbId.season,
        episode: tmdbId.episode,
      };
    }

    let entries = [];

    // Prefer the last successful mirror while its cache is fresh. If it
    // fails, fall through to all remaining mirrors.
    const cachedMirror = this.activeMirrorCache
      && Date.now() - this.activeMirrorCache.ts < this.activeMirrorTtl
      ? this.activeMirrorCache.baseUrl
      : undefined;

    if (!cachedMirror) {
      this.activeMirrorCache = undefined;
    }

    const candidateOrder = cachedMirror
      ? [cachedMirror, ...this.candidates.filter((candidate) => candidate !== cachedMirror)]
      : this.candidates;

    for (const baseUrl of candidateOrder) {
      try {
        const endpoint = new URL('/mediahubmx-source.json', baseUrl);

        const response = await this.fetcher.textPost(ctx, endpoint, JSON.stringify(payload), {
          timeout: 6000,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'User-Agent': 'MediaHubMX/2',
            'Origin': baseUrl,
            'Referer': `${baseUrl}/${type === 'series' ? 'series' : 'movies'}`,
          },
        });

        const parsed = typeof response === 'string' ? JSON.parse(response) : response;

        if (Array.isArray(parsed)) {
          entries = parsed;

          if (entries.length > 0) {
            this.activeMirrorCache = { baseUrl, ts: Date.now() };
            break;
          }
        }
      } catch {
        // try next mirror
      }
    }

    const germanLanguages = new Set(['de', 'deu', 'ger', 'german', 'deutsch']);

    const usable = entries.filter((entry) =>
      entry.type === 'url'
      && typeof entry.url === 'string'
      && /^https?:\/\//i.test(entry.url)
      && (
        !entry.languages?.length
        || entry.languages.some((language) => germanLanguages.has(language.trim().toLowerCase()))
      ));

    const seen = new Set();
    const results = [];

    for (const entry of usable) {
      if (!entry.url || seen.has(entry.url)) {
        continue;
      }

      seen.add(entry.url);

      results.push({
        url: new URL(entry.url),
        meta: {
          countryCodes: [CountryCode.de],
        },
      });
    }

    return results;
  }
}
