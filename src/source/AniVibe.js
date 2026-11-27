// src/source/AniVibe.js
// anivibe.me — AniList-keyed anime aggregator; the addon rides its megua
// direct-HLS family (sub + dub, 1080p, headerless). Task 565.
//
// MEASURED (see src/nuvio/anivibe.cjs for the full evidence log):
//   - the site's own discovery API is IP-fenced from the Render egress
//     (404 via /proxy while pages serve 200) — the addon's lane is the
//     API-free megua family, production-verified playable through /proxy
//     (master 200 with children rewritten; rewritten segment 206, 0x47
//     MPEG-TS, ffprobe h264 1920x1080);
//   - the lane keys on AniList ids (Frieren's 28-episode span fingerprint
//     under 154587; season entries per-season: AoT S2 = 20958; movies under
//     their own MOVIE entries: Mugen Train = 112151);
//   - AniList mapping rides vidly's exported resolveAnilistId (one
//     conservative matcher: exact normalized title + episode-count guard +
//     S≥2 season rungs — the Task-447 wrong-season class stays covered).

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TMDB_PRIMARY = process.env.TMDB_API_KEY || '439c478a771f35c05022f9feabcca01c';

const require_ = createRequire(import.meta.url);

let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/anivibe.cjs'); }
  catch (e) {
    console.error(`[anivibe] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

export class AniVibe extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anivibe';
    this.label = 'AniVibe';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = 'https://anivibe.me';
    // Task 110 capabilities — the registry picks these up at boot (routing,
    // anime-only scheduling incl. the Task-144 anime-movie verdict lane,
    // configure-UI tags): no hand-maintained list edits needed.
    this.usesNuvioExtractor = true; // nuvioForceHls cards → /proxy whole-tree
    this.animeOnly = true;
    this.tags = ['Anime', 'HLS', '1080p', 'Dub', 'Fast'];
    this.fetcher = fetcher;
    this.ttl = 5 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // The anime verdict (vidly's measured gate): TMDB original_language ja
    // + genre 16 (Animation). anivibe.me carries nothing else — an honest
    // zero on non-anime rounds (the provider also gates defensively).
    let isAnime = false;
    try {
      const { gotScraping } = await import('got-scraping');
      const path = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${path}/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
      assertPublicProbeEntry(url);
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200) {
        const data = JSON.parse(r.body);
        isAnime = (data.original_language === 'ja') &&
          (data.genres || []).some((g) => g.id === 16);
      }
    } catch { /* best effort — honest default stays false */ }

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'series' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        provider.getStreams({
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          isAnime,
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 30000))),
      ]);
    } catch (e) {
      console.error(`[anivibe] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const results = [];
    for (const s of streams) {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
      let parsed;
      try { parsed = new URL(s.url); } catch { continue; }
      const isDub = s._cat === 'dub';
      results.push({
        url: parsed,
        format: Format.hls,
        meta: {
          // the AniChan card law: nuvioForceHls routes the card through the
          // /proxy whole-tree path (relative segments rewritten — the chain
          // measured 0x47-playable from Render exactly this way)
          countryCodes: isDub ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
          title: `${title} (${this.label} ${isDub ? 'Dub' : 'Sub'} · ${s.quality || 'Auto'})`,
          sourceId: this.id,
          sourceLabel: this.label,
          height: 1080,
          nuvioProvider: true,
          nuvioForceHls: true,
        },
      });
    }

    console.log(`[anivibe] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
