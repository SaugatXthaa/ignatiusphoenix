// src/source/AnimeCube.js
// animecube.live — donghua/anime series via Dailymotion + Rumble (Task 209)
//
// User-uploaded draft (/home/z/my-project/upload/AnimeCube.js) ported to
// src/nuvio/animecube.cjs (see that file for the RE chain + measurements).
//
// SUB/DUB (user requirement "get sub and dub audios for animes"):
//   - The site's sources payload carries goodSub:true (verified SRT-subs on
//     the Dailymotion player) — surfaced as a 📄 SUB tag on the card.
//   - The Dailymotion master playlist carries the episode's audio tracks;
//     multi-audio (dub) episodes surface through the player's track picker
//     on the SAME master URL — the card is labeled Multi-Audio when TMDB
//     marks the title anime AND the payload advertises more than one source
//     (site convention: separate dailymotion sources per audio version).
//   - NuvioExtractor routes the HLS master through /proxy with the
//     geo.dailymotion.com Referer; the proxy rewrites every variant +
//     segment + subtitle-track URL, so audio/sub tracks survive the hop.
//
// 4K: the payload's quality:"4K" (measured on ling-cage-tab-1-ep-1) maps
// to a 2160p card — the site serves 4K Dailymotion masters where available.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'animecube.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[animecube] failed to load scraper: ${e?.message || e}`); }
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
  return undefined;
}

// Detect anime via TMDB genres + original language (for [SUB+DUB] labeling)
async function isAnimeContent(fetcher, ctx, tmdbId) {
  try {
    const type = tmdbId.season ? 'tv' : 'movie';
    const url = new URL(`https://api.themoviedb.org/3/${type}/${tmdbId.id}`);
    const { TMDB_PRIMARY } = await import('../utils/site-secrets.cjs');
    url.searchParams.set('api_key', TMDB_PRIMARY);
    const data = await fetcher.json(ctx, url);
    if (!data) return false;
    if ((data.genres || []).some((g) => g.id === 16)) return true;
    if (data.original_language === 'ja' || data.original_language === 'zh') return true;
    return false;
  } catch {
    return false;
  }
}

export class AnimeCube extends Source {
  constructor(fetcher) {
    super();
    this.id = 'animecube';
    this.label = 'AnimeCube';
    // The site hosts anime series (and anime films listed as one-tab pages);
    // ANIME_ONLY registration skips movie requests unless the anime-movie
    // verdict fires (Task 69 semantics — same class as anipm/animo).
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja, CountryCode.en];
    // Task 598: instance tags — the monitor's basketFor() reads source.tags
    // (NOT the curated addonConfig rows), and without an 'Anime' tag the
    // donghua-only catalog rode the general western basket, which structurally
    // zeroed every sweep (the Task-301 donghua class). 'Anime' switches the
    // mixed basket's anime picks on — Demon Hunter/Swallowed Star are
    // delivery-proven donghua titles (Task 301/304 probes).
    this.tags = ['Anime', 'HLS', 'Dub'];
    this.baseUrl = 'https://animecube.live';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const log = (m) => console.log(`[animecube] ${m}`);
    try {
      return await this._resolve(ctx, id, log);
    } catch (e) {
      // Task 304 durability: the TMDB prelude (getTmdbNameAndYear) rethrows
      // raw fetcher errors during TMDB flaps — measured as a bare `error:
      // "Error"` on the debug probe with zero telemetry. Any prelude/upstream
      // throw is now a LOGGED honest zero, never a masked failure.
      log(`resolve failed (${e?.message || e?.constructor?.name || e}) — honest zero`);
      return [];
    }
  }

  async _resolve(ctx, id, log) {
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // TMDB flaps rethrow raw (tmdbFetch rethrows non-429) — degrade per call:
    // title → "TMDB <id>", isAnime already catches internally.
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId).catch(() => [null, null]);
    const title = (name || `TMDB ${tmdbId.id}`) + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year || ''})`);
    const isAnime = await isAnimeContent(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    // Light API chain (sitemap-cache → RSC → registry → sources → geo) —
    // measured ~2-4s; the geo resolution can add 2-3s on flaky rounds.
    let streams;
    try {
      streams = await Promise.race([
        // Task 623c: pass the wrapper's TMDB-resolved name down (repo 429-backoff
        // + cache law) — the provider's own raw TMDB fetch 429'd under the
        // 82-source burst and honest-zeroed every merged round while the
        // isolated /debug call succeeded.
        mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, name),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 28000))),
      ]);
    } catch (e) {
      console.error(`[animecube] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Multi-version episodes advertise several sources (one per audio track
    // on the site convention) — label those Multi-Audio (dub availability).
    const multiVersion = streams.length > 1;

    const enriched = streams.map((s) => {
      const height = parseHeight(s.quality) || 1080;
      const platform = s._platform || 'embed';
      const platformLabel = platform === 'dailymotion' ? 'Dailymotion' : platform === 'rumble' ? 'Rumble' : platform;
      const subTag = s._goodSub ? ' 📄 SUB' : '';
      const dubTag = multiVersion ? ' [SUB+DUB]' : '';
      const displayTitle = `[AnimeCube ${height}p ${platformLabel} ${s._goodSub ? 'Multi-Sub' : ''}]${dubTag}${subTag}`;

      return {
        url: s.url,
        quality: height + 'p',
        title: displayTitle,
        name: `AnimeCube - ${platformLabel} ${s.quality || height + 'p'}`,
        headers: s.headers || undefined,
        _countryCodes: [CountryCode.multi, CountryCode.ja, CountryCode.en],
        _platform: platformLabel,
        _isAnime: isAnime,
        _goodSub: s._goodSub === true,
        _multiAudio: multiVersion,
      };
    });

    const results = buildStreamResults({
      streams: enriched,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    for (const r of results) {
      const m = enriched.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._countryCodes) r.meta.countryCodes = m._countryCodes;
      if (m._isAnime) {
        r.meta.audioLabel = 'Japanese';
        r.meta.isMultiAudio = m._multiAudio === true;
      }
      if (m._goodSub) r.meta.hasSubtitles = true;
    }

    console.log(`[animecube] ${results.length} card(s)${isAnime ? ' [anime]' : ''} (${mediaType})`);
    return results;
  }
}
