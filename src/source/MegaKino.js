// src/source/MegaKino.js
// Task 380 — MegaKino (megakino20.com) — German movies, ported from the
// user-supplied TypeScript draft (Sources.zip, webstreamr-family).
// FAITHFUL port; mechanical adaptations:
//   - getTmdbId/getTmdbNameAndYear arg order (fetcher, ctx, …).
//   - The draft's `memoizee` dependency is replaced by an instance-level
//     TTL cache (the repo does not carry memoizee and no new deps are
//     added; identical 1h maxAge + single-key normalizer semantics).
//   - The draft's cacheVersion field is a webstreamr-internal cache-buster
//     with no reader in this repo — not ported.
//
// Flow: DataLife GET search (title, then title+year) → ranked /films/*.html
// match → collect iframe/data-link/data-url/option players; same-domain
// player pages are followed once (up to 6) to reach the external hosters.
// The yg=token interstitial is answered via /index.php?yg=token (the shared
// Fetcher's cookie jar — tough-cookie — stores the Set-Cookie issued through
// the got-scraping fallback; the direct path is stateless, so the port also
// replays any set-cookie headers it observes itself, see note below).

import * as cheerio from 'cheerio';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear } from '../utils/index.js';
import { Source } from './Source.js';

const BASE_URL_TTL = 3600000; // 1h — the draft's memoizee maxAge

export class MegaKino extends Source {
  constructor(fetcher) {
    super();
    this.id = 'megakino';
    this.label = 'MegaKino';
    this.contentTypes = ['movie'];
    this.countryCodes = [CountryCode.de];
    this.baseUrl = 'https://megakino20.com/';
    this.tags = ['Multi-Server', 'Regional'];
    this.domainKey = 'megakino';
    this.fetcher = fetcher;
    this._baseUrlCache = undefined; // { url, ts } — replaces memoizee
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId, 'de');
    const baseUrl = await this.getBaseUrl(ctx);

    const pageUrl = await this.fetchPageUrl(ctx, baseUrl, name, year);
    if (!pageUrl) return [];

    const html = await this.fetchHtml(ctx, pageUrl, baseUrl);
    const $ = cheerio.load(html);
    const title = $('meta[property="og:title"]').attr('content')?.trim() ?? `${name} (${year})`;

    const results = new Map();
    const nestedPages = new Map();

    const collectUrl = (raw, referer) => {
      if (!raw) return;
      const value = raw.trim().replace(/^['"]|['"]$/g, '');
      if (!value || value === 'about:blank' || value.startsWith('javascript:')) return;

      try {
        const url = value.startsWith('//') ? new URL(`https:${value}`) : new URL(value, referer);
        if (!/^https?:$/.test(url.protocol)) return;
        if (url.hostname.includes('youtube.com') || url.hostname.includes('youtu.be')) return;

        if (url.hostname === pageUrl.hostname) {
          if (url.href !== pageUrl.href) nestedPages.set(url.href, url);
          return;
        }

        results.set(url.href, { url, referer });
      } catch {
        // Ignore malformed player URLs.
      }
    };

    this.collectPlayers($, pageUrl, collectUrl);

    // Some MegaKino layouts put the actual hoster links into an intermediate
    // player page. Follow same-domain iframe/player pages once and collect
    // the external hosters from there as well.
    for (const nestedUrl of Array.from(nestedPages.values()).slice(0, 6)) {
      try {
        const nestedHtml = await this.fetchHtml(ctx, nestedUrl, baseUrl, pageUrl);
        const nested$ = cheerio.load(nestedHtml);
        this.collectPlayers(nested$, nestedUrl, collectUrl);
      } catch {
        // A broken secondary player must not hide the remaining hosters.
      }
    }

    return Array.from(results.values()).map(({ url, referer }) => ({
      url,
      meta: {
        countryCodes: [CountryCode.de],
        referer: referer.href,
        title,
      },
    }));
  }

  collectPlayers($, referer, collectUrl) {
    $('iframe[src], iframe[data-src], [data-link], [data-url], option[value]').each((_i, el) => {
      collectUrl($(el).attr('src'), referer);
      collectUrl($(el).attr('data-src'), referer);
      collectUrl($(el).attr('data-link'), referer);
      collectUrl($(el).attr('data-url'), referer);

      const value = $(el).attr('value');
      if (value?.startsWith('http') || value?.startsWith('//')) collectUrl(value, referer);
    });
  }

  async fetchPageUrl(ctx, baseUrl, name, year) {
    // MegaKino currently uses the DataLife Engine GET search URL. Searching
    // by title is more reliable than IMDb because the visible site catalogue
    // carries title/year metadata but not necessarily IMDb IDs.
    for (const searchTerm of [name, `${name} ${year}`]) {
      try {
        const searchUrl = new URL(baseUrl);
        searchUrl.searchParams.set('do', 'search');
        searchUrl.searchParams.set('subaction', 'search');
        searchUrl.searchParams.set('story', searchTerm);

        const html = await this.fetchHtml(ctx, searchUrl, baseUrl);
        const $ = cheerio.load(html);
        const normalizedName = this.normalize(name);
        let firstMatch;
        let bestMatch;

        $('a.poster.grid-item[href], #dle-content a[href], a[href*="/films/"]').each((_i, el) => {
          const href = $(el).attr('href');
          if (!href) return;

          let url;
          try {
            url = new URL(href, baseUrl);
          } catch {
            return;
          }

          if (url.hostname !== baseUrl.hostname) return;
          if (!url.pathname.includes('/films/') || !/\.html$/i.test(url.pathname)) return;

          const card = $(el).closest('a.poster.grid-item, .poster, .shortstory, article, li, div');
          const candidateTitle = [
            card.find('.poster__title').first().text(),
            card.find('img[alt]').first().attr('alt'),
            $(el).attr('title'),
            $(el).text(),
          ].filter(Boolean).join(' ');
          const searchable = this.normalize(`${candidateTitle} ${decodeURIComponent(url.pathname)}`);

          if (!searchable.includes(normalizedName)) return;

          firstMatch ??= url;
          const cardText = card.text();
          if (cardText.includes(String(year)) || url.pathname.includes(String(year))) {
            bestMatch ??= url;
          }
        });

        const result = bestMatch ?? firstMatch;
        if (result) return result;
      } catch {
        // Try the next title variant.
      }
    }

    return undefined;
  }

  async fetchHtml(ctx, url, baseUrl, referer = baseUrl) {
    const headers = {
      'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      'Referer': referer.href,
    };

    let html = await this.fetcher.text(ctx, url, { headers });

    // MegaKino can answer with a lightweight yg=token interstitial. The
    // request to the token endpoint establishes the normal session cookie.
    // (The draft relied on the Fetcher's shared cookie jar; this repo's
    // direct transport is stateless, so the port replays the observed
    // set-cookie values explicitly on the retry — same outcome, no shared
    // code touched.)
    if (html.includes('yg=token')) {
      try {
        let setCookies = [];
        try {
          const tokenResponse = await this.fetcher.fetch(ctx, new URL('/index.php?yg=token', baseUrl), {
            headers: {
              'Accept': '*/*',
              'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
              'Referer': url.href,
              'X-Requested-With': 'XMLHttpRequest',
            },
          });
          const raw = tokenResponse.headers?.['set-cookie'];
          setCookies = Array.isArray(raw) ? raw : (raw ? [raw] : []);
        } catch { /* token endpoint may reject; retry anyway */ }

        const cookie = setCookies
          .map((c) => c.split(';')[0].trim())
          .filter(Boolean)
          .join('; ');

        html = await this.fetcher.text(ctx, url, {
          headers: cookie ? { ...headers, Cookie: cookie } : headers,
        });
      } catch {
        // Return the original response; the caller will simply find no match.
      }
    }

    return html;
  }

  async getBaseUrl(ctx) {
    const cached = this._baseUrlCache;
    if (cached && Date.now() - cached.ts < BASE_URL_TTL) return new URL(cached.url);
    try {
      const url = await this.fetcher.getFinalRedirectUrl(ctx, new URL(this.baseUrl));
      this._baseUrlCache = { url: url.href, ts: Date.now() };
      return url;
    } catch {
      return new URL(this.baseUrl);
    }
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
