// src/source/Cineby.js
// cineby.by — movies, series and anime with multi-quality HLS streams (up to 4K)
//
// Task 357 REWRITE (2026-10-26): the Task 258 filmu chain is dead —
// embed.filmu.in 301s every path (incl. /api/singularity-*) to vidly.pro,
// which serves a Next.js SPA (prod evidence: cineby 0/4 titles, '[filmu]
// got-scraping error' on every probe). The family's embed player lives at
// vidly.pro/embed/{movie,tv}/... behind a SEALED-TOKEN protocol, fully
// reverse-engineered from the public embed bundle (Task 357): flight-payload
// sealed+token extraction → FNV-keystream sealed decode (server list) →
// per-server /api/sources sealed decode → absolute HLS masters on the
// filmu-family CDNs (img.rousav.tech, verified playable DIRECT). Full trail
// in src/nuvio/vidly.cjs.
//
// Task 40 reverse engineering (HISTORICAL, backend now dead):
//   https://cineby.by/ is a Laravel Livewire catalog (TMDB-driven). Its player
//   pages iframe vidking.net embeds — movie /embed/movie/<tmdbId>, series
//   /embed/tv/<tmdbId>/<s>/<e> — so the playable backend WAS vidking's
//   api.speedracelight.com (seed + XOR keystream "mvm1" cipher, full trail in
//   src/nuvio/cineby.cjs).
//
// Audio metadata: the cdn server serves the original audio. We use TMDB's
// original_language for the honest audio label (same pattern as VidEasy):
//   - Japanese (ja) → "Audio: Japanese" (anime)
//   - Korean (ko)   → "Audio: Korean"   (K-drama)
//   - English (en)  → "Audio: English"
//   - Other         → no specific language shown (just "Original")
// The language servers' own labels (English/Hindi) flow through per-card via
// buildStreamResults' title parsing.
//
// Anime: vidking serves anime from the same servers (Frieren/One Piece verified
// at 2160p). No dub servers exist in the current bundle — original audio + all
// working servers + inline subs is the full honest coverage of this site.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getImdbId, getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
// Task 390 (audit-cf-run1: got-tier Cineby): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Task 357: backend swapped to the vidly.pro sealed-token chain (filmu dead —
// header note). Same getStreams(tmdbId, mediaType, season, episode) calling
// convention as filmu.cjs / the dormant cineby.cjs.
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'vidly.cjs');
const require_ = createRequire(import.meta.url);

// Cache the scraper module — module code doesn't change between requests
// (same pattern as VidEasy; avoids reload churn per request).
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[cineby] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// Map TMDB original_language to PhoeniX CountryCode — same table as VidEasy
const LANG_TO_CC = {
  ja: CountryCode.ja,
  ko: CountryCode.ko,
  en: CountryCode.en,
  zh: CountryCode.zh,
  hi: CountryCode.hi,
  fr: CountryCode.fr,
  es: CountryCode.es,
  de: CountryCode.de,
  pt: CountryCode.pt,
  it: CountryCode.it,
};

export class Cineby extends Source {
  constructor(fetcher) {
    super();
    this.id = 'cineby';
    this.label = 'Cineby';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://cineby.by';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min — stream URLs have short-lived tokens
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // imdbId — preloaded for the filmu videasy family contract (the
    // singularity backend itself is TMDB-keyed; imdb rides along for
    // future provider swaps)
    let imdbId = '';
    try {
      imdbId = (await getImdbId(this.fetcher, ctx, tmdbId)).id || '';
    } catch { /* best effort */ }

    // original_language → honest audio label (ja anime / ko K-drama / en)
    let originalLang = '';
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`;
      const { gotScraping } = await import('got-scraping');
      assertPublicProbeEntry(url);
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200) {
        originalLang = JSON.parse(r.body).original_language || '';
      }
    } catch { /* best effort */ }
    const langCC = LANG_TO_CC[originalLang];
    const countryCodes = langCC
      ? [CountryCode.multi, langCC]
      : [CountryCode.multi]; // Unknown language — don't show wrong audio

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    console.log(`[Cineby] Request: tmdb=${tmdbId.id} type=${mediaType}${tmdbId.season ? ` S${tmdbId.season}E${tmdbId.episode || 1}` : ''} imdb=${imdbId || '-'} origLang=${originalLang || '-'}`);
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // Direct require (cached) instead of callNuvioProvider — the provider takes
    // preloaded TMDB meta (title/year/imdbId) to skip a duplicate TMDB call.
    // Task 258: the filmu endpoints answer deterministically (verified live),
    // so the stochastic-sweep retry shrinks to one re-roll and the srlSeed
    // down-cache is gone with the dead backend. Race cap 30s still guards the
    // resolver's 35s SOURCE_TIMEOUT.
    const EMPTY_RETRY_MAX = 1;
    const EMPTY_RETRY_DELAY_MS = 2000;

    // Task 465 SIGNATURE FIX (measured): the Task-357 handoff called the filmu
    // engine POSITIONALLY; Task 452's vidly.cjs getStreams takes an OPTIONS
    // OBJECT. The positional call destructured the number → tmdbId undefined →
    // '/movie/undefined' 404 → provider 0 (the exact log line the Task-464
    // Q-sweep misread as an 'engine probe shape'). Invisible until now: the
    // prod-egress 403 zeroed BOTH sources so cineby's structural zero could
    // not present itself. Object shape = the Vidly.js caller parity.
    const callProvider = () => mod.getStreams({
      tmdbId: String(tmdbId.id),
      mediaType, // 'movie' | 'tv' — vidly.cjs maps both to its internal kind
      season: tmdbId.season || undefined,
      episode: tmdbId.episode || undefined,
      title: name,
      isAnime: false, // anime TMDB ids ride the /tv route (measured); the AniList Katana leg stays a vidly-source bonus
    });

    const preloaded = { title: name, year: year ? String(year) : '', imdbId };

    let streams;
    try {
      streams = await Promise.race([
        (async () => {
          let out = await callProvider();
          for (let attempt = 0; Array.isArray(out) && out.length === 0 && attempt < EMPTY_RETRY_MAX; attempt++) {
            await new Promise(r => setTimeout(r, EMPTY_RETRY_DELAY_MS));
            out = await callProvider();
          }
          return out;
        })(),
        new Promise(r => setTimeout(() => r(null), 30000)),
      ]);
    } catch (e) {
      console.error(`[cineby] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams)) return [];
    console.log(`[Cineby] provider returned ${streams.length} streams`);

    return buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes,
      ctx,
    });
  }
}
