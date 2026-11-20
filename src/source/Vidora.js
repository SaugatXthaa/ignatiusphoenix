// src/source/Vidora.js — vidora.ac (Task 605; Task 606 shared 4K lanes)
//
// https://vidora.ac/ is a TMDB/MAL-driven embed API whose React player is the
// SAME hls.lol backend family the Atlantic source serves. This source adds
// the lanes vidora carries that Atlantic does NOT (the full measured lane
// verdict + the skipped/overlap documentation live in src/nuvio/vidora.cjs):
//   Dizipal    — pal.hls.lol/resolve → route.transcode.cfd master
//                (English-DEFAULT + Türkçe audio group, 720p+1080p measured)
//   ZokoAnime  — anime.hls.lol/zokoanime (hls; sub=Japanese / dub=English
//                audio faces, embedded en vtt measured)
//   AnimeSalt  — anime.hls.lol/animesalt (hls; 5-audio group jpn/eng/tel/
//                tam/hin + embedded subs)
//   AnimeGG    — anime.hls.lol/animegg (mp4 ladder; the site's own provider
//                order is animesalt → zokoanime → animegg)
// Task 606 (owner-confirmed): the SHARED hls.lol lanes (Abigail/Aphrodite/
// Moscow/Silvia/Theia/Vespera/Fs/Chione/Lyra — the 4K class: Theia 2160p,
// Abigail 4K HDR10 PQ, Aphrodite 2160p masters) now surface under this
// source's name TOO — vidora.cjs's shared chain rides atlantic's own
// getStreams through the getStreamsShared memo (one upstream pass per title
// per TTL window when both sources are enabled) and ships relabeled COPIES
// of the validated cards; cards sort 4K-first (the atlantic law).
// The anime lanes ride atlantic's resolveAnilistForTmdb (additive Task-605
// export): exact-match AniList mapping, fail-open when the Render AniList
// gate is blocked (the Task-495 instrument tracks it).
//
// Subtitles: cards carry none of their own except the anime lanes' measured
// embedded rows — StreamResolver merges the unified natsuki+granite set (the
// SAME providers the vidora player uses) into every card.
//
// Audio metadata: the card face comes from TMDB original_language (real
// fetched data — ja → Japanese anime, ko → Korean, en → English) plus the
// languages buildStreamResults parses from the REAL server/audio names
// ("Türkçe", "English", "Japanese" audio groups). Nothing invented.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getImdbId, getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
// Task 390 (audit-cf-run1: got-tier Vidora): entry+final-hop egress policy on the TMDB leg
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'vidora.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[vidora] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// TMDB original_language → honest audio flag (same table as Atlantic)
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

export class Vidora extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vidora';
    this.label = 'Vidora';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://vidora.ac';
    this.fetcher = fetcher;
    // Payload URLs are opaque signed blobs upstream; the site refetches every
    // play. Same rotation law as Atlantic (payload workers rotate ~30-60s;
    // 60s TTL keeps cached cards inside the payload lifetime).
    this.ttl = 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    let imdbId = '';
    try {
      imdbId = (await getImdbId(this.fetcher, ctx, tmdbId)).id || '';
    } catch { /* best effort — natsuki matches by tmdbId without it */ }

    // original_language → honest audio label — fetched in PARALLEL with the
    // scraper (it only feeds buildStreamResults' countryCodes, so the serial
    // path pays zero for it; the Atlantic Task-493 production evidence).
    const mediaType0 = tmdbId.season ? 'tv' : 'movie';
    const origLangP = (async () => {
      try {
        const url = `https://api.themoviedb.org/3/${mediaType0}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`;
        const { gotScraping } = await import('got-scraping');
        assertPublicProbeEntry(url);
        const r = await gotScraping.get(url, {
          headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
          timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
        });
        assertPublicFinalHopUrl(r && r.url);
        return r.statusCode === 200 ? (JSON.parse(r.body).original_language || '') : '';
      } catch { return ''; }
    })().catch(() => '');

    const mediaType = mediaType0;
    console.log(`[Vidora] Request: tmdb=${tmdbId.id} type=${mediaType}${tmdbId.season ? ` S${tmdbId.season}E${tmdbId.episode || 1}` : ''} imdb=${imdbId || '-'} (origLang pending)`);
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // One empty retry absorbs transient upstream windows — SKIPPED when the
    // first attempt already consumed most of the client budget (the Atlantic
    // law; a retry would blow past it and zero the source again).
    const EMPTY_RETRY_MAX = 1;
    const EMPTY_RETRY_DELAY_MS = 2000;
    const EMPTY_RETRY_MAX_FIRST_MS = 8000;

    const preloaded = {
      title: name,
      year: year ? String(year) : '',
      imdbId,
      hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
      // Route all upstream GETs through the addon Fetcher (the Task-55 law —
      // kills the Render bare-fetch DNS-stall class in-budget).
      fetcher: this.fetcher,
      ctx,
    };

    let streams;
    try {
      const t0 = Date.now();
      let out = await mod.getStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null, preloaded);
      for (let attempt = 0; Array.isArray(out) && out.length === 0 && attempt < EMPTY_RETRY_MAX; attempt++) {
        if (Date.now() - t0 > EMPTY_RETRY_MAX_FIRST_MS) {
          console.log(`[Vidora] first attempt took ${Date.now() - t0}ms — skipping empty-retry (client budget)`);
          break;
        }
        await new Promise((r) => setTimeout(r, EMPTY_RETRY_DELAY_MS));
        out = await mod.getStreams(tmdbId.id, mediaType, tmdbId.season || null, tmdbId.episode || null, preloaded);
      }
      streams = out;
    } catch (e) {
      console.error(`[vidora] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams)) return [];
    const originalLang = await Promise.race([origLangP, new Promise((r) => setTimeout(() => r(''), 9000))]);
    console.log(`[Vidora] provider returned ${streams.length} streams (origLang=${originalLang || '-'})`);
    const langCC = LANG_TO_CC[originalLang];
    const countryCodes = langCC ? [CountryCode.multi, langCC] : [CountryCode.multi];

    const results = buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes,
      ctx,
    });
    return results;
  }
}
