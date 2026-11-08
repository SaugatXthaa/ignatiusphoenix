// src/source/Cinecat.js
// beta.cinecat.eu — P-Stream-family multi-server aggregator onboarded as one
// source (Task 310). The upstream provider engine was lifted from cinecat's
// own browser bundle (string tables decoded; full trail in
// src/nuvio/cinecat.cjs) and re-implemented server-side:
//
//   ZCDN    — cinecat's own CDN resolver (tmdb-keyed HLS master, 4K ceiling,
//             on-demand "queued" titles polled) — live-verified
//   FEB     — febbox.andresdev.org public SuperStream proxy (imdb-keyed;
//             4k_hdr HLS master + ORG/ORG[HDR]/2160p…360p mp4 files; optional
//             ui-token rides the SAME febbox_ui_token config as Aether)
//   XPRIME  — backend.xprime.tv 13-server fan-out (darkness/primenet/primebox/
//             mary/rage/marant/harbour/fendi/fox/kraken/phoenix/volkswagen/
//             pseudo), turnstile sent empty, per-server honest skip
//   LUMEN   — lul.aether.cx (cinecat 'lul' provider, aether.cx Referer/Origin)
//   SUBS    — sub.vdrk.site keyless multi-language VTT + provider-provided
//             subtitle tracks (xprime) merged per-language, cap 20
//
// Anime: same TV path (tmdb/imdb keyed) — febbox + xprime + zcdn serve anime
// episodes; dub language tokens flow from filenames via buildStreamResults.
// Cards route through NuvioExtractor (usesNuvioExtractor), HLS masters direct
// (CORS_ALLOWED upstreams), Lumen via /proxy with aether.cx headers.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getImdbId, getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
// Task 390 (audit-cf-run1: got-tier Cinecat): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'cinecat.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[cinecat] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// febbox ui token ladder — SAME config key as Aether (fem gateway): one token
// serves both the fem SuperStream engine and cinecat's public febbox proxy.
// Task 318: full four-name env ladder mirrored (2Peckle/Aether parity —
// the fix1 lesson; the partial two-name ladder silently starved this source when
// the operator armed FEBBOX_API_KEY/FEBBOX_JWT).
// Task 350: the ladder became the SHARED dual-rung resolver
// (utils/febboxToken.cjs) — BOTH rungs (per-user config + FEBBOX_* env) are
// passed to the provider as memo-ordered candidates and every token-consuming
// leg walks them until one produces content (a dead token answers a silent
// empty — content is the only honest discriminator). uiToken stays the
// ladder-first token for anything still reading it.
import { febboxTokenCandidates } from '../utils/febboxToken.cjs';
function resolveFebboxToken(ctx) {
  return febboxTokenCandidates(ctx)[0]?.token || '';
}

export class Cinecat extends Source {
  constructor(fetcher) {
    super();
    this.id = 'cinecat';
    this.label = 'Cinecat';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://beta.cinecat.eu';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min — HLS masters are stable, febbox files long-lived
    // Task 110 auto-registration flags
    this.usesNuvioExtractor = true;
    this.tags = ['4K', 'HLS', 'Subtitles', 'Anime', 'Fast', 'Mainstream'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // imdbId — febbox + vdrk legs are imdb-keyed
    let imdbId = '';
    try {
      imdbId = (await getImdbId(this.fetcher, ctx, tmdbId)).id || '';
    } catch { /* best effort */ }

    // anime detection (TMDB) — honest language labeling + ja country code.
    // Task 314 (flappy-round class): this used to be a SEQUENTIAL prelude
    // (up to 8s of got-scraping before any leg started) — on the 0.1-CPU prod
    // instance it burned 8 of the 35-45s per-source race and pushed the whole
    // cinecat chain past the round cut (prod-measured: merged Frieren rounds
    // 36-40s, cinecat absent 2/3). The detection now starts IMMEDIATELY and
    // runs in parallel with the entire stream wave; it is awaited only where
    // consumed (the tokyo-kyoto gate inside the provider via isAnimePromise,
    // and the markers/country composition below).
    const detectAnime = (async () => {
      try {
        const type = tmdbId.season ? 'tv' : 'movie';
        const { gotScraping } = await import('got-scraping');
        assertPublicProbeEntry(
          `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`,
        );
        const r = await gotScraping.get(
          `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`,
          { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, timeout: { request: 8000 }, throwHttpErrors: false, http2: false },
        );
        assertPublicFinalHopUrl(r && r.url);
        if (r.statusCode === 200) {
          const data = JSON.parse(r.body);
          return data.original_language === 'ja' && (data.genres || []).some((g) => g.id === 16);
        }
      } catch { /* best effort */ }
      return false;
    })();
    const isAnimePromise = detectAnime;

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    const uiToken = resolveFebboxToken(ctx);
    const febboxCands = febboxTokenCandidates(ctx);
    const logs = [];
    const log = (m) => { logs.push(m); };

    let cards;
    try {
      const t0 = Date.now();
      cards = await mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
        imdbId,
        title,
        name, // clean TMDB name — Task 312 tokyo-kyoto leg maps AniList from it
        isAnime: false, // sync fallback — the real gate rides isAnimePromise (Task 314)
        isAnimePromise, // Task 314: detection races the wave, awaited inside the tokyo gate
        year,
        uiToken,
        febboxCands, // Task 350: dual-rung failover (config + env, memo-ordered)
        log,
      });
      const dt = Date.now() - t0;
      // Task 60 empty-retry pattern (CineJoy): a fast empty (<8s) gets ONE
      // re-roll — cold DNS/TLS on any of the 4 legs can blank a first wave.
      // Task 314: the re-roll gate stays at 8s DELIBERATELY — a contended
      // slow-empty re-roll would double the CPU burn against the rest of the
      // round (stealing scheduler slots from the other 35 sources); the flap
      // is fixed at the budget layer (runner zcdn 15s / engine 32s / tokyo leg
      // 24s) instead.
      if (Array.isArray(cards) && cards.length === 0 && dt < 8000) {
        await new Promise((r) => setTimeout(r, 1200));
        cards = await mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          imdbId, title, name, isAnime: false, isAnimePromise, year, uiToken, febboxCands, log,
        });
      }
    } catch (e) {
      console.error(`[cinecat] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (logs.length) {
      // Task 330 (diagnosability): the /debug/source ALS capture truncates each
      // console line at 220 chars — emitting all leg results as ONE joined line
      // meant the `legs done` breakdown (zcdn=/lumen=/febbox=/engine=/tokyo=/
      // xprimeServers= counts) never survived on prod, so zero/flap rounds were
      // undiagnosable without Render logs. One line per entry keeps every count
      // inside the capture budget.
      for (const m of logs) console.log(`[cinecat] ${m}`);
    }

    if (!Array.isArray(cards) || cards.length === 0) return [];

    const isAnime = await isAnimePromise; // markers/country — resolution races the wave above

    // Compose enriched titles — streamTitle carries ONLY markers (the base
    // title is prepended by buildStreamResults; including it here duplicates).
    const results = [];
    for (const c of cards) {
      if (!c || !c.url || !String(c.url).startsWith('http')) continue;
      const isHls = /\.m3u8(\?|$)/i.test(String(c.url)) || c.quality?.includes('HLS');
      const markers = [];
      if (c.quality) markers.push(c.quality);
      markers.push(isHls ? 'HLS' : 'WEB-DL');
      markers.push('Multi-Subs');
      if (isAnime) markers.push('Japanese');
      const serverTag = String(c.server || 'Cinecat').toUpperCase();
      results.push({
        url: String(c.url),
        quality: c.quality || (isHls ? 'Auto (HLS)' : '1080p'),
        title: `[${serverTag}] ${markers.join(' · ')}`,
        name: `Cinecat - ${c.server || 'Stream'}`,
        headers: c.headers || {},
        subtitles: c.subtitles || [],
      });
    }

    return buildStreamResults({
      streams: results,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: isAnime ? [CountryCode.multi, CountryCode.ja] : [CountryCode.multi, CountryCode.en],
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });
  }
}
