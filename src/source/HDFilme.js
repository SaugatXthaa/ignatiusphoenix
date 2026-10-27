// src/source/HDFilme.js
// Task 380 — HDFilme (hd-filme.lat) — German movies + series, ported from
// the user-supplied TypeScript draft (Sources.zip, webstreamr-family).
// FAITHFUL port; only mechanical adaptations: getTmdbId/getTmdbNameAndYear
// arg order (fetcher, ctx, …) and TmdbId.formatSeasonAndEpisode static.
//
// Flow: resolve the live origin (15min cache; configured domain →
// getFinalRedirectUrl → known-current candidate probe) → DataLife search
// variants (Staffel N / sNeN for episodes) → ranked .html detail page →
// collect [data-link]/[data-src]/[data-url]/iframe src hosters filtered by
// the STREAMING_HOSTS allow-list.

import * as cheerio from 'cheerio';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';

const STREAMING_HOSTS = [
  'voe', 'dood', 'streamtape', 'veev', 'vinovo', 'vidhide', 'dhtpre',
  'mixdrop', 'supervideo', 'uqload', 'filelion', 'lulustream', 'fastream',
  'dropload', 'savefiles', 'streamembed', 'vidara', 'vidsonic', 'filemoon',
  'meinecloud', 'devideosrc',
];

function isStreamingHost(hostname) {
  return STREAMING_HOSTS.some((host) => hostname.includes(host));
}

export class HDFilme extends Source {
  constructor(fetcher) {
    super();
    this.id = 'hdfilme';
    this.label = 'HDFilme';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.de];
    // HDFILME_AUTO_REDIRECT_V1 — keep the known domain as the configured
    // default; if HDFilme moves again and the old domain redirects, detect
    // the new origin once and use it for search/detail requests.
    this.baseUrl = 'https://hd-filme.lat';
    this.tags = ['Multi-Server', 'Regional'];
    this.domainKey = 'hdfilme';
    this.resolvedBaseUrlCache = undefined; // { url, ts }
    this.resolvedBaseUrlTtl = 15 * 60 * 1000;
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId, 'de');

    const streamPageUrl = await this.fetchStreamPageUrl(ctx, name, year, tmdbId.season, tmdbId.episode);
    if (!streamPageUrl) {
      return [];
    }

    const title = tmdbId.season
      ? `${name} ${TmdbId.formatSeasonAndEpisode(tmdbId)}`
      : `${name} (${year})`;

    try {
      const pageBody = await this.fetcher.text(ctx, streamPageUrl);
      const $ = cheerio.load(pageBody);
      const links = new Map();

      const addLink = (raw) => {
        if (!raw) return;
        const value = raw.trim();
        if (!value || value === 'about:blank' || value.startsWith('javascript:')) return;

        try {
          const parsed = value.startsWith('//')
            ? new URL(`https:${value}`)
            : new URL(value, streamPageUrl);

          if (parsed.hostname === streamPageUrl.hostname) return;
          if (!isStreamingHost(parsed.hostname)) return;
          links.set(parsed.href, parsed);
        } catch {
          // invalid url
        }
      };

      $('[data-link], [data-src], [data-url], iframe[src], iframe[data-src]').each((_i, el) => {
        addLink($(el).attr('data-link'));
        addLink($(el).attr('data-src'));
        addLink($(el).attr('data-url'));
        addLink($(el).attr('src'));
      });

      // HDFILME_COMMENTED_ROWS_RESCUE (Task 380, measured live): hd-filme
      // shares kinoger's DLE template and serves SOME page variants with
      // the episode rows HTML-COMMENTED OUT (<!--<li><a id="supervideo-1_1"
      // data-link="https://supervideo.cc/embed-…">). cheerio ignores
      // commented elements, so when the live scan found nothing, regex the
      // raw HTML for those rows — same addLink filters (same-host skip +
      // STREAMING_HOSTS allow-list). For series the row id carries the
      // S_E suffix, so the rescue stays episode-exact; movies (no season)
      // scan every row exactly like the live path would.
      if (links.size === 0) {
        const suffix = tmdbId.season && tmdbId.episode ? `-${tmdbId.season}_${tmdbId.episode}` : null;
        for (const match of pageBody.matchAll(/data-link="([^"]+)"/g)) {
          const value = match[1].trim();
          if (!/^https?:\/\//i.test(value)) continue; // commented /vod premium rows stay out
          if (suffix) {
            const rowId = pageBody.slice(Math.max(0, match.index - 200), match.index)
              .match(/id="[a-z0-9]+-(\d+)_(\d+)"/i);
            if (!rowId || Number(rowId[1]) !== tmdbId.season || Number(rowId[2]) !== tmdbId.episode) continue;
          }
          addLink(value);
        }
      }

      return Array.from(links.values()).map((url) => ({
        url,
        meta: { countryCodes: [CountryCode.de], referer: streamPageUrl.href, title },
      }));
    } catch {
      return [];
    }
  }

  async fetchStreamPageUrl(ctx, title, year, season, episode) {
    const activeBaseUrl = await this.resolveActiveBaseUrl(ctx);

    const searchTerms = season && episode
      ? [`${title} Staffel ${season}`, `${title} s${season}e${episode}`, title]
      : [title];

    for (const searchTerm of searchTerms) {
      const searchUrl = new URL(`/index.php?do=search&subaction=search&story=${encodeURIComponent(searchTerm)}`, activeBaseUrl);
      try {
        const searchPageText = await this.fetcher.text(ctx, searchUrl);
        const $ = cheerio.load(searchPageText);
        const normalizedTitle = this.normalize(title);
        let bestMatch;
        let firstMatch;

        $('a[href]').each((_i, el) => {
          const href = $(el).attr('href');
          if (!href || href.startsWith('javascript:') || href === '#') return;

          let candidateUrl;
          try {
            candidateUrl = new URL(href, activeBaseUrl);
          } catch {
            return;
          }

          if (candidateUrl.hostname !== activeBaseUrl.hostname) return;
          if (!/\.html(?:$|\?)/i.test(candidateUrl.href)) return;

          const container = $(el).closest('.box-product, .product-item, .film-item, .shortstory, article, li');
          const text = `${$(el).text()} ${$(el).attr('title') ?? ''} ${container.text()}`.trim();
          const normalizedText = this.normalize(text);
          const hrefText = this.normalize(decodeURIComponent(candidateUrl.pathname));

          if (!normalizedText.includes(normalizedTitle) && !hrefText.includes(normalizedTitle)) return;

          firstMatch ??= candidateUrl;

          const yearMatches = text.includes(String(year)) || candidateUrl.pathname.includes(String(year));
          const seasonMatches = season === undefined || new RegExp(`(?:staffel|season|s)[-_\\s]*0*${season}(?:\\D|$)`, 'i').test(`${text} ${candidateUrl.pathname}`);

          if (yearMatches && seasonMatches) {
            bestMatch ??= candidateUrl;
          }
        });

        if (bestMatch ?? firstMatch) {
          return bestMatch ?? firstMatch;
        }
      } catch {
        // try next search variant
      }
    }

    return undefined;
  }

  async resolveActiveBaseUrl(ctx) {
    const now = Date.now();

    if (
      this.resolvedBaseUrlCache
      && now - this.resolvedBaseUrlCache.ts < this.resolvedBaseUrlTtl
    ) {
      return new URL(this.resolvedBaseUrlCache.url);
    }

    const configuredBaseUrl = new URL(this.baseUrl);
    let activeBaseUrl = configuredBaseUrl;

    try {
      const redirectedUrl = await this.fetcher.getFinalRedirectUrl(ctx, configuredBaseUrl);

      if (redirectedUrl?.protocol === 'https:' || redirectedUrl?.protocol === 'http:') {
        // We only need the current site origin. Search/detail paths are
        // generated separately below.
        activeBaseUrl = new URL('/', redirectedUrl);
      }
    } catch {
      // Redirect probing must never make HDFilme disappear completely. If
      // HEAD/redirect probing fails, use the configured domain and let the
      // normal request path try it as before.
    }

    // HDFILME_DOMAIN_FALLBACK_V1 — the old domain can answer server-side
    // clients with 403 instead of exposing the browser redirect. Keep the
    // configured default while testing, but probe the known-current entry
    // point when no redirect could be resolved. getFinalRedirectUrl() is
    // also applied to the candidate, so future domain moves can still be
    // followed automatically.
    if (activeBaseUrl.hostname === configuredBaseUrl.hostname) {
      const candidates = [
        new URL('https://hd-filme.lat/'),
      ];

      for (const candidate of candidates) {
        try {
          let resolvedCandidate = candidate;

          try {
            resolvedCandidate = await this.fetcher.getFinalRedirectUrl(ctx, candidate, { timeout: 6000 });
          } catch {
            // Candidate may reject HEAD but still accept normal GET.
          }

          const candidateOrigin = new URL('/', resolvedCandidate);

          const html = await this.fetcher.text(ctx, candidateOrigin, { timeout: 6000 });

          if (/hd[- ]?filme/i.test(html) || /hdfilme/i.test(html)) {
            activeBaseUrl = candidateOrigin;
            break;
          }
        } catch {
          // Try next known entry point.
        }
      }
    }

    this.resolvedBaseUrlCache = {
      url: activeBaseUrl.href,
      ts: now,
    };

    return activeBaseUrl;
  }

  normalize(value) {
    return value
      .toLocaleLowerCase('de-DE')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
}
