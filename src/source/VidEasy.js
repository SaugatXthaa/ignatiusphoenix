// src/source/VidEasy.js
// videasy — movies and TV series with multi-quality HLS streams (up to 4K)
//
// Task 258 REWRITE (2026-10-13): the speedracelight backend (WINGS seed +
// "mvm1" cipher over 10 servers, src/nuvio/videasy.cjs) is dead at the edge —
// 502 with every transport from every egress (measured; filmu's own videasy
// pool ALSO 407s on the seed, confirming upstream-wide death). Revived via
// filmu's videasy aggregator: showbox.filmu.in/scrape/Videasy/{movie|tv}/
// {imdb|tmdb{id}} with filmu's x-api-key → provider streams (Phoenix/Seattle/
// Paris) that ship REQUIRED vidy.st Origin/Referer headers — verified: bare
// curl 403s, with the shipped headers the paleoak master returns #EXTM3U.
// Cards carry requestHeaders; the resolver wraps HLS+Referer through /proxy
// (Task 143 pattern). Full trail in src/nuvio/filmu.cjs.
//
// Task 73/74 provider design (HISTORICAL, backend dead):
//   the Nuvio provider queried 10 speedracelight servers in parallel
//   (Hydrogen, Titanium, Oxygen, Lithium, Krypton, Carbon, Aluminium,
//   Nitrogen, Neon, Helium) → HLS from moon.ironwallnet.net with
//   Referer: https://www.vidking.net/

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { encodeDl, heightOf } from '../utils/playtimeResolve.js';
// Task 390 (audit-cf-run1: got-tier VidEasy.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'filmu.cjs');
const require_ = createRequire(import.meta.url);

// Cache the scraper module — videasy.cjs is obfuscated and has
// initialization side effects that break on reload. Caching is safe
// because the module code doesn't change between requests.
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[videasy] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// Map TMDB original_language to PhoeniX CountryCode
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

export class VidEasy extends Source {
  constructor(fetcher) {
    super();
    this.id = 'videasy';
    this.label = 'VidEasy';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://player.videasy.net';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Fetch TMDB details to get original_language for correct audio metadata
    let originalLang = '';
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || ''}`;
      const { gotScraping } = await import('got-scraping');
      assertPublicProbeEntry(url); // refusal → caught below → lang stays unknown (honest default)
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200) {
        const data = JSON.parse(r.body);
        originalLang = data.original_language || '';
      }
    } catch { /* best effort */ }

    // Map original_language to countryCodes — don't guess, only add if known
    const langCC = LANG_TO_CC[originalLang];
    const countryCodes = langCC
      ? [CountryCode.multi, langCC]
      : [CountryCode.multi]; // Unknown language — don't show wrong audio

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    // Task 258: filmu videasy-scrape backend (showbox pool, deterministic —
    // measured). Direct require (cached) instead of callNuvioProvider — the
    // old obfuscated videasy scraper's init breaks under createRequire and
    // the new module is plain CJS. One empty re-roll kept (pool resolvers can
    // hiccup); race cap 30s guards the resolver's 35s SOURCE_TIMEOUT.
    const mod = getScraperModule();
    if (!mod || typeof mod.getVideasyStreams !== 'function') return [];

    const EMPTY_RETRY_MAX = 1;
    const EMPTY_RETRY_DELAY_MS = 2000;

    const preloaded = { title: name, year: year ? String(year) : '' };

    let streams;
    try {
      streams = await Promise.race([
        (async () => {
          let out = await mod.getVideasyStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null, preloaded);
          for (let attempt = 0; Array.isArray(out) && out.length === 0 && attempt < EMPTY_RETRY_MAX; attempt++) {
            await new Promise(r => setTimeout(r, EMPTY_RETRY_DELAY_MS));
            out = await mod.getVideasyStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null, preloaded);
          }
          return out;
        })(),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 30000))),
      ]);
    } catch (e) {
      console.error(`[videasy] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams)) return [];

    const results = buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes,
      ctx,
    });

    // Task 150: /dl play-time wrap. videasy finals embed per-request tokens
    // measured dead within <3min ("bad tok" 400 on a 2-minute-old URL) while
    // Stremio caches stream lists client-side without a bound — list→play
    // delay = dead card = "stuck on loading". The stable /dl card re-runs
    // this same scraper at play and 302s to a fresh, header-validated
    // stream (the provider's own headers first, documented vidking.net
    // fallback). Alignment: buildStreamResults skips exactly (!url ||
    // !startsWith http || URL-parse fail), one result per surviving stream,
    // in order.
    const dlTags = [];
    const hCount = new Map();
    for (const s of streams) {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
      try { new URL(s.url); } catch { continue; }
      const h = heightOf(s.quality);
      const i = hCount.get(h) || 0;
      hCount.set(h, i + 1);
      dlTags.push({ h, i });
    }
    return results.map((r, idx) => {
      const tag = dlTags[idx];
      if (!tag) return r;
      const dlUrl = new URL(
        `/dl/${encodeDl({ r: 'videasy', id: tmdbId.id, t: mediaType, s: tmdbId.season || 0, e: tmdbId.episode || 0, q: tag.h, i: tag.i })}`,
        ctx.hostUrl,
      );
      return { ...r, url: dlUrl };
    });
  }
}
