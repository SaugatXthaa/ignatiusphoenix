// src/source/KinoGer.js
// Task 380 — KinoGer (kinoger.*) — German movies + series, ported from the
// user-supplied TypeScript draft (Sources.zip, webstreamr-family). FAITHFUL
// port with two mechanical adaptations to THIS repo's Fetcher surface:
//
//   1. getTmdbId/getTmdbNameAndYear arg order is (fetcher, ctx, …) here.
//   2. The draft read the final URL after redirects from axios'
//      response.request.res.responseUrl — the shared Fetcher resolves
//      {status, headers, data} and follows redirects internally without
//      exposing the final URL. fetchTextAndLearnDomain therefore follows
//      the redirect chain MANUALLY with maxRedirects:0 (same pattern the
//      SerienStream port + Fetcher.getFinalRedirectUrl use), which both
//      yields the true final URL for Referer/relative-URL resolution and
//      preserves the KINOGER_DOMAIN_REDIRECT_V2 domain-learning behavior.
//
// Everything else is the draft's logic unchanged:
//   - Bootstrap domain kinoger.beer; if the site redirects to another
//     kinoger.* origin the final origin is learned and reused (ad/external
//     redirects are never learned).
//   - Hosters come from [data-link] attributes (movies) and
//     id="…-S_E"-suffixed rows (series); YouTube trailers filtered.
//   - Legacy .show(...) JS structures parsed as a fallback layout.
//   - Search normalization: umlaut transliteration + compact variants,
//     ranked candidates (year/staffel scoring) instead of blind first hit.
//
// Hosters land in the standard extractor chain: vidara (dedicated), dood
// (DoodStream), mixdrop, supervideo, uqload, lulustream, dropload, filemoon,
// savefiles, vidsonic, veev …; voe.sx/streamtape.com ride EmbedResolver.

import * as cheerio from 'cheerio';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear } from '../utils/index.js';
import { Source } from './Source.js';

export class KinoGer extends Source {
  constructor(fetcher) {
    super();
    this.id = 'kinoger';
    this.label = 'KinoGer';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.de];
    // KINOGER_DOMAIN_REDIRECT_V2 — bootstrap domain only; the final origin
    // is learned automatically from kinoger.* redirects and reused.
    this.baseUrl = 'https://kinoger.beer';
    this.activeBaseUrl = this.baseUrl;
    this.tags = ['Multi-Server', 'Regional'];
    this.domainKey = 'kinoger';
    this.fetcher = fetcher;
  }

  // Task 597: Task-416 probeNote lane — the source diagnoses its own down.
  // MEASURED 2026-11-19: the site (kinoger.beer → kinoger.blog, both live)
  // answers 200 from ordinary egress but Cloudflare 403s the addon server's
  // datacenter IP on every transport (got-scraping browser fingerprint incl.).
  // The note only ever renders on a down row (SourceMonitor finalizeBasket);
  // the verdict math is untouched.
  probeNote() {
    return 'KinoGer\u2019s Cloudflare refuses the addon server\u2019s datacenter IP \u2014 the site works in normal browsers. Auto-rechecks every sweep.';
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);

    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId, 'de');

    const pageUrl = await this.fetchPageUrl(
      ctx,
      name,
      year,
      Boolean(tmdbId.season),
      tmdbId.season ?? 1,
    );

    if (!pageUrl) {
      return [];
    }

    const title = tmdbId.season
      ? `${name} ${tmdbId.season}x${tmdbId.episode}`
      : `${name} (${year})`;

    const season = tmdbId.season ?? 1;
    const episode = tmdbId.episode ?? 1;

    const seasonIndex = season - 1;
    const episodeIndex = episode - 1;

    const { html, finalUrl } = await this.fetchTextAndLearnDomain(ctx, pageUrl);

    const urls = [];

    // KINOGER_DATA_LINK_V2 — current kinoger.beer pages expose hosters
    // directly via data-link="https://…" (movies) and per-episode rows
    // id="doodstream-1_3" data-link="https://voe…" (series).
    const $ = cheerio.load(html);

    const episodeSuffix = `-${season}_${episode}`;

    $('[data-link]').each((_i, element) => {
      const rawUrl = $(element).attr('data-link')?.trim();

      if (!rawUrl) {
        return;
      }

      if (tmdbId.season) {
        const elementId = $(element).attr('id') ?? '';

        if (!elementId.endsWith(episodeSuffix)) {
          return;
        }
      }

      try {
        const candidate = new URL(rawUrl, finalUrl);

        if (
          candidate.protocol !== 'http:'
          && candidate.protocol !== 'https:'
        ) {
          return;
        }

        // KinoGer also exposes YouTube trailers via data-link.
        // Do not return trailers as playable movie/series streams.
        if (
          /(^|\.)youtube\.com$/i.test(candidate.hostname)
          || /(^|\.)youtu\.be$/i.test(candidate.hostname)
        ) {
          return;
        }

        urls.push(candidate);
      } catch {
        // Ignore malformed player URLs.
      }
    });

    /*
     * Legacy KinoGer fallback — older layouts stored streams inside
     * JavaScript .show(...) structures. Kept so a layout/domain rollback
     * does not break the source again.
     */
    Array.from(html.matchAll(/\.show\(.*/g))
      .map((showJsMatch) =>
        this.findEpisodeUrlInShowJs(showJsMatch[0], seasonIndex, episodeIndex))
      .filter((url) => url !== undefined)
      .forEach((url) => urls.push(url));

    /*
     * KINOGER_COMMENTED_ROWS_RESCUE (Task 380, measured live): the DLE
     * template serves SOME page variants with the episode rows
     * HTML-COMMENTED OUT (<!--<li><a id="supervideo-1_1"
     * data-link="https://supervideo.cc/embed-…">…), e.g. the
     * /15085-game-of-thrones-stream-deutsch-kostenlos.html hub when
     * fetched server-side. cheerio correctly ignores commented elements,
     * so the live [data-link] loop above sees zero rows even though the
     * SAME rows exist verbatim in the raw HTML. When the primary
     * extraction is empty, scan the raw HTML for those rows and apply
     * the exact same filters (episode suffix, protocol, YouTube).
     */
    if (urls.length === 0) {
      for (const match of html.matchAll(/id="[a-z0-9]+-(\d+)_(\d+)"[^>]*data-link="([^"]+)"/gi)) {
        if (Number(match[1]) !== season || Number(match[2]) !== episode) continue;
        try {
          const candidate = new URL(match[3].trim(), finalUrl);
          if (candidate.protocol !== 'http:' && candidate.protocol !== 'https:') continue;
          if (/(^|\.)youtube\.com$/i.test(candidate.hostname)
            || /(^|\.)youtu\.be$/i.test(candidate.hostname)) continue;
          urls.push(candidate);
        } catch { /* malformed row URL — skip */ }
      }
    }

    // Deduplicate hosters — some layouts expose the same player in both
    // the current HTML and the legacy JS.
    const uniqueUrls = Array.from(
      new Map(urls.map((url) => [url.href, url])).values(),
    );

    return uniqueUrls.map((url) => ({
      url,
      meta: {
        countryCodes: [CountryCode.de],
        referer: finalUrl.href,
        title,
      },
    }));
  }

  // Follows the redirect chain manually (maxRedirects:0) so the FINAL URL
  // is known for Referer/relative resolution, and learns any kinoger.*
  // origin moves. Ad/external redirects are never learned.
  async fetchTextAndLearnDomain(ctx, url) {
    let currentUrl = url;
    let html = '';
    let finalUrl = url;

    for (let hop = 0; hop < 6; hop++) {
      const response = await this.fetcher.fetch(ctx, currentUrl, { maxRedirects: 0 });

      html = String(response.data ?? '');
      finalUrl = currentUrl;

      const location = response.headers?.location;
      const locationValue = Array.isArray(location) ? location[0] : location;

      if (!locationValue || !(response.status >= 300 && response.status < 400)) {
        break;
      }

      let nextUrl;
      try {
        nextUrl = new URL(locationValue, currentUrl.href);
      } catch {
        break;
      }

      if (nextUrl.href === currentUrl.href) break;
      currentUrl = nextUrl;
    }

    // Only learn redirects which still belong to KinoGer — this prevents
    // an advertising/external redirect from becoming the new base URL.
    if (
      /(^|\.)kinoger\./i.test(finalUrl.hostname)
      && finalUrl.origin !== this.activeBaseUrl
    ) {
      this.activeBaseUrl = finalUrl.origin;
    }

    return { html, finalUrl };
  }

  findEpisodeUrlInShowJs(showJs, seasonIndex, episodeIndex) {
    let episodeUrl;

    showJs.matchAll(/\[(.*?)]/g).forEach((urlsMatch, season) => {
      if (season !== seasonIndex || !urlsMatch[1]) {
        return;
      }

      const urlMatch = (urlsMatch[1].split(',')[episodeIndex] ?? '')
        .match(/https?:\/\/[^\s'"<>]+/);

      if (!urlMatch) {
        return;
      }

      try {
        episodeUrl = new URL(urlMatch[0]);
      } catch {
        // Ignore malformed URLs in legacy JS blobs.
      }
    });

    return episodeUrl;
  }

  // KINOGER_SEARCH_NORMALIZATION_V3 — KinoGer titles are not always written
  // exactly like TMDb titles (Vision Quest → VisionQuest). Try the original
  // name plus normalized/compact variants and rank the returned entries
  // instead of blindly taking the first year match.
  async fetchPageUrl(ctx, keyword, year, isSeries, season) {
    const normalizeTitle = (value) => value
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '');

    const removeResultMetadata = (value) => value
      .replace(/\(\s*\d{4}\s*\)/g, '')
      .replace(/\s*-\s*staffel\s*\d+/gi, '')
      .trim();

    const compactKeyword = keyword.replace(/[\s\-_.:,;'"’!?&/\\()[\]{}]+/g, '');

    const transliteratedKeyword = keyword
      .replace(/ä/gi, (match) => (match === 'Ä' ? 'Ae' : 'ae'))
      .replace(/ö/gi, (match) => (match === 'Ö' ? 'Oe' : 'oe'))
      .replace(/ü/gi, (match) => (match === 'Ü' ? 'Ue' : 'ue'))
      .replace(/ß/g, 'ss');

    const compactTransliterated = transliteratedKeyword.replace(
      /[\s\-_.:,;'"’!?&/\\()[\]{}]+/g,
      '',
    );

    const queries = Array.from(new Set([
      keyword.trim(),
      compactKeyword.trim(),
      transliteratedKeyword.trim(),
      compactTransliterated.trim(),
    ].filter(Boolean)));

    const wantedTitle = normalizeTitle(keyword);

    for (const query of queries) {
      const searchUrl = new URL(
        `/?do=search&subaction=search&titleonly=3&story=${encodeURIComponent(query)}&x=0&y=0&submit=submit`,
        this.activeBaseUrl,
      );

      let html;
      let finalUrl;
      try {
        ({ html, finalUrl } = await this.fetchTextAndLearnDomain(ctx, searchUrl));
      } catch {
        continue; // next query variant
      }

      const $ = cheerio.load(html);

      const candidates = $('.title a')
        .map((_i, element) => {
          const href = $(element).attr('href');
          const text = $(element).text().replace(/\s+/g, ' ').trim();

          if (!href || !text) {
            return undefined;
          }

          const baseTitle = normalizeTitle(removeResultMetadata(text));

          let score = 0;

          if (text.includes(`(${year})`)) {
            score += 100;
          }

          if (baseTitle === wantedTitle) {
            score += 80;
          } else if (
            baseTitle.includes(wantedTitle)
            || wantedTitle.includes(baseTitle)
          ) {
            score += 40;
          }

          if (isSeries) {
            const exactSeason = new RegExp(`\\bstaffel\\s*${season}\\b`, 'i').test(text);

            if (exactSeason) {
              score += 100;
            } else if (/\bstaffel\s*\d+\b/i.test(text)) {
              score += 20;
            }
          } else if (/\bstaffel\s*\d+\b/i.test(text)) {
            // Do not accidentally choose the series when TMDb asked for the
            // movie with the same name/year.
            score -= 150;
          }

          return { href, text, score };
        })
        .get()
        .filter((candidate) => candidate !== undefined)
        .sort((a, b) => b.score - a.score);

      const best = candidates[0];

      if (!best || best.score <= 0) {
        continue;
      }

      return new URL(best.href, finalUrl.origin || this.activeBaseUrl);
    }

    return undefined;
  }
}
