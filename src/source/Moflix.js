// src/source/Moflix.js
// Task 380 — Moflix (moflix-stream.xyz) — German movies + series, ported
// from the user-supplied TypeScript draft (Sources.zip, webstreamr-family).
// FAITHFUL port; mechanical adaptations: getTmdbId/getTmdbNameAndYear arg
// order (fetcher, ctx, …) and TmdbId.formatSeasonAndEpisode static.
//
// MOFLIX_HTML_BOOTSTRAP_V1 — the public HTML routes carry all required data
// in window.bootstrapData (balanced-brace extraction — safer than a
// non-greedy regex because the JSON embeds HTML strings). The protected
// /api/v1/search endpoint is intentionally NOT used (CF-challenged).
//
//   Movie:  /search/<name> → primary_video.id → /watch/<videoId>
//           → watchPage.video + alternative_videos
//   Series: /search/<name> → title id → /titles/<id>/<slug>/season/S/episode/E
//           → episodePage.episode.videos (+ primary_video)
//
// Premium-locked rows are skipped; category must be 'full'; quality strings
// map to meta.height (2160/1440/1080/720/576/480/360) which this repo's
// StreamResolver uses for the height-based card sort — up to 4K ships.
// The draft's priority=1000 is deliberately NOT ported — this repo sorts
// cards by meta.priority DESC and 71 existing sources sit at 0; a nonzero
// value would distort the global ordering (behavior-neutral integration).
// The draft's 1h ttl IS kept (mirrors rotate faster than static catalogs).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear } from '../utils/index.js';
import { Source } from './Source.js';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
  + 'AppleWebKit/537.36 (KHTML, like Gecko) '
  + 'Chrome/155.0.0.0 Safari/537.36';

export class Moflix extends Source {
  constructor(fetcher) {
    super();
    this.id = 'moflix';
    this.label = 'Moflix';
    this.baseUrl = 'https://moflix-stream.xyz';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.de];
    this.tags = ['Multi-Server', 'Regional'];
    this.domainKey = 'moflix';
    this.ttl = 3600000; // 1h — mirrors change more often than static catalogues
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);

    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId, 'de');

    const isSeries = type === 'series' || tmdbId.season !== undefined;

    const queries = this.buildSearchQueries(name, originalName);

    const title = await this.findTitle(ctx, queries, tmdbId.id, isSeries, year);

    if (!title) {
      return [];
    }

    const displayName = title.name || name;

    if (isSeries) {
      const season = tmdbId.season;
      const episode = tmdbId.episode;

      if (season === undefined || episode === undefined) {
        return [];
      }

      return await this.fetchEpisodeResults(
        ctx,
        title,
        season,
        episode,
        `${displayName} ${season}x${episode}`,
      );
    }

    const videoId = title.primary_video?.id;

    if (!videoId) {
      return [];
    }

    return await this.fetchMovieResults(ctx, videoId, `${displayName} (${year})`);
  }

  // Search using original and normalized variants.
  // Examples: Vision Quest → VisionQuest; Spider-Man → Spider Man / SpiderMan
  buildSearchQueries(name, originalName) {
    const variants = [name, originalName];

    for (const value of [name, originalName]) {
      if (!value) continue;

      variants.push(value.replace(/[\s\-_.:,;'"’!?&/\\()[\]{}]+/g, ''));
      variants.push(
        value.replace(/[\-_.:,;'"’!?&/\\()[\]{}]+/g, ' ').replace(/\s+/g, ' ').trim(),
      );
    }

    return Array.from(new Set(
      variants.map((value) => value?.trim()).filter((value) => Boolean(value)),
    ));
  }

  normalizeTitle(value) {
    return value
      .toLowerCase()
      .replace(/ä/g, 'a')
      .replace(/ö/g, 'o')
      .replace(/ü/g, 'u')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '');
  }

  slugify(value) {
    return value
      .toLowerCase()
      .replace(/ä/g, 'a')
      .replace(/ö/g, 'o')
      .replace(/ü/g, 'u')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  slugCandidates(title) {
    const normal = this.slugify(title.name);

    const german = title.name
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    return Array.from(new Set(
      [title.slug, normal, german].filter((value) => Boolean(value)),
    ));
  }

  async fetchBootstrap(ctx, url) {
    // NOTE: moflix-stream.xyz's front gate 403s every request whose Accept
    // header contains "text/html" (measured A/B 2026-10-28: Accept text/html*
    // → 403 on both the direct transport and the got-scraping fallback;
    // Accept: */* → 200). The draft's webstreamr Fetcher sent a different
    // Accept, so this adaptation only restores the draft's INTENT (fetch the
    // page) under this environment's gate. The shared Fetcher's default
    // Accept is overridden by options.headers, so */* wins end-to-end.
    const response = await this.fetcher.fetch(ctx, url, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': '*/*',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
      timeout: 25000,
    });

    const html = String(response.data ?? '');

    return this.parseBootstrap(html);
  }

  // Extract window.bootstrapData using balanced-brace parsing. This is
  // safer than a simple non-greedy regex because the JSON contains
  // embedded HTML strings.
  parseBootstrap(html) {
    const marker = 'window.bootstrapData';

    const markerIndex = html.indexOf(marker);

    if (markerIndex < 0) {
      return undefined;
    }

    const braceStart = html.indexOf('{', markerIndex);

    if (braceStart < 0) {
      return undefined;
    }

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = braceStart; index < html.length; index++) {
      const char = html[index];

      if (inString) {
        if (escaped) {
          escaped = false;
          continue;
        }

        if (char === '\\') {
          escaped = true;
          continue;
        }

        if (char === '"') {
          inString = false;
        }

        continue;
      }

      if (char === '"') {
        inString = true;
        continue;
      }

      if (char === '{') {
        depth++;
      } else if (char === '}') {
        depth--;

        if (depth === 0) {
          const json = html.slice(braceStart, index + 1);

          try {
            return JSON.parse(json);
          } catch {
            return undefined;
          }
        }
      }
    }

    return undefined;
  }

  async findTitle(ctx, queries, tmdbId, isSeries, year) {
    const wantedNames = new Set(queries.map((query) => this.normalizeTitle(query)));

    for (const query of queries) {
      const url = new URL(`/search/${encodeURIComponent(query)}`, this.baseUrl);

      const bootstrap = await this.fetchBootstrap(ctx, url).catch(() => undefined);

      const results = bootstrap?.loaders?.searchPage?.results ?? [];

      const titles = results.filter(
        (result) => result.model_type === 'title' && Boolean(result.is_series) === isSeries,
      );

      // Best possible match: exact TMDb ID.
      const exactTmdb = titles.find((result) => Number(result.tmdb_id) === tmdbId);

      if (exactTmdb) {
        return exactTmdb;
      }

      // Fallback for incomplete old Moflix metadata.
      const scored = titles
        .map((result) => {
          let score = 0;

          if (result.year === year) {
            score += 100;
          }

          const normalized = this.normalizeTitle(result.name);

          if (wantedNames.has(normalized)) {
            score += 100;
          } else if (Array.from(wantedNames).some(
            (wanted) => normalized.includes(wanted) || wanted.includes(normalized),
          )) {
            score += 40;
          }

          return { result, score };
        })
        .sort((a, b) => b.score - a.score);

      if (scored[0] && scored[0].score >= 100) {
        return scored[0].result;
      }
    }

    return undefined;
  }

  qualityHeight(quality) {
    if (!quality) {
      return undefined;
    }

    const value = quality.toLowerCase();

    if (value.includes('2160') || /\b4k\b/i.test(value)) return 2160;
    if (value.includes('1440')) return 1440;
    if (value.includes('1080')) return 1080;
    if (value.includes('720')) return 720;
    if (value.includes('576')) return 576;
    if (value.includes('480')) return 480;
    if (value.includes('360')) return 360;
    if (/^sd$/i.test(quality.trim())) return 576;

    return undefined;
  }

  buildVideoResults(videos, referer, displayTitle) {
    const results = [];
    const seen = new Set();

    for (const video of videos) {
      if (video.premium_locked === true) {
        continue;
      }

      if (video.category && video.category !== 'full') {
        continue;
      }

      const src = video.src?.trim();

      if (!src) {
        continue;
      }

      let url;

      try {
        url = new URL(src);
      } catch {
        continue;
      }

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        continue;
      }

      if (/(^|\.)youtube\.com$/i.test(url.hostname) || /(^|\.)youtu\.be$/i.test(url.hostname)) {
        continue;
      }

      if (seen.has(url.href)) {
        continue;
      }

      seen.add(url.href);

      const height = this.qualityHeight(video.quality);
      const mirror = video.name?.trim() || video.hoster?.trim() || 'Stream';
      const quality = video.quality?.trim();

      results.push({
        url,
        meta: {
          countryCodes: [CountryCode.de],
          referer: referer.href,
          title: [displayTitle, mirror, quality].filter(Boolean).join(' · '),
          ...(height ? { height } : {}),
        },
      });
    }

    return results;
  }

  async fetchMovieResults(ctx, videoId, displayTitle) {
    const pageUrl = new URL(`/watch/${videoId}`, this.baseUrl);

    const bootstrap = await this.fetchBootstrap(ctx, pageUrl).catch(() => undefined);

    const watchPage = bootstrap?.loaders?.watchPage;

    if (!watchPage) {
      return [];
    }

    const videos = [
      ...(watchPage.video ? [watchPage.video] : []),
      ...(watchPage.alternative_videos ?? []),
    ];

    return this.buildVideoResults(videos, pageUrl, displayTitle);
  }

  async fetchEpisodeResults(ctx, title, season, episode, displayTitle) {
    for (const slug of this.slugCandidates(title)) {
      const pageUrl = new URL(
        `/titles/${title.id}/${slug}/season/${season}/episode/${episode}`,
        this.baseUrl,
      );

      const bootstrap = await this.fetchBootstrap(ctx, pageUrl).catch(() => undefined);

      const episodePage = bootstrap?.loaders?.episodePage;
      const episodeData = episodePage?.episode;

      if (!episodeData) {
        continue;
      }

      if (episodeData.season_number !== season || episodeData.episode_number !== episode) {
        continue;
      }

      const videos = [
        ...(episodeData.videos ?? []),
        ...(episodeData.primary_video ? [episodeData.primary_video] : []),
      ];

      return this.buildVideoResults(videos, pageUrl, displayTitle);
    }

    return [];
  }
}
