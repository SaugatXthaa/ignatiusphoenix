// src/source/Mapple.js — mapple.fun (Task 288, user-uploaded site-bundle port)
//
// https://mapple.fun/ is a TMDB-driven SPA with 4 stream servers (Zeus,
// Prometheus, Persephone, Poseidon) behind a request-token → playback-init
// (+ SHA-256 proof-of-work) → encrypted stream-endpoint chain. Full protocol
// in src/nuvio/mapple.cjs. Direct HLS up to 4K; masters can carry webvtt
// subtitle tracks (proxy-wrapped onto every card) and demuxed audio groups
// (the anime multi-audio/dub class — the per-server master ships instead of
// bare variants so players resolve the groups; see mapple.cjs card-shape doc).
//
// Subtitles: in-source tracks (EXT-X-MEDIA TYPE=SUBTITLES, same-origin gated)
// are attached as meta.subtitles; the universal subtitle engine additionally
// merges the addon-wide set into every card (Task 55 architecture).
//
// Anime: rides the TV path (TMDB ids) — original_language feeds the honest
// audio flag (Atlantic pattern); dubs surface via the master's AUDIO groups.
//
// Egress: mapple.fun is Cloudflare-fronted (measured 2026-10-18 — sandbox HKG
// hard WAF block, Render managed challenge on plain fetch). The provider's
// ladder is Fetcher → got-scraping (Chrome TLS) → curl; if every rung is
// challenged the source ships honest zeros and self-heals when the gate
// clears (vidy.st precedent).

import { fileURLToPath } from 'url';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { createRequire } from 'module';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'mapple.cjs');
const require_ = createRequire(import.meta.url);

let _mod = null;
function getProviderModule() {
  if (_mod) return _mod;
  try {
    _mod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[mapple] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _mod;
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

export class Mapple extends Source {
  constructor(fetcher) {
    super();
    this.id = 'mapple';
    this.label = 'Mapple';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://mapple.fun';
    this.fetcher = fetcher;
    // stream URLs embed the resolve session's tokens; upstream expiry is
    // unmeasured (CF blocks our sandbox) — 3min keeps cached cards inside a
    // plausible token window while bounding the PoW-heavy re-resolve cost.
    this.ttl = 3 * 60 * 1000;
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '4K', '1080p', 'Multi-Server', 'Subtitles', 'Multi-Audio', 'Anime'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // original_language → honest audio flag — parallel with the provider
    // (Atlantic pattern: serial TMDB calls under resolve storms ate the
    // client budget there; this feeds only countryCodes, so it races).
    const mediaType0 = tmdbId.season ? 'tv' : 'movie';
    const origLangP = (async () => {
      try {
        const url = `https://api.themoviedb.org/3/${mediaType0}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`;
        const { gotScraping } = await import('got-scraping');
        const r = await gotScraping.get(url, {
          headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
          timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
        });
        return r.statusCode === 200 ? (JSON.parse(r.body).original_language || '') : '';
      } catch { return ''; }
    })().catch(() => '');

    console.log(`[Mapple] Request: tmdb=${tmdbId.id} type=${mediaType0}${tmdbId.season ? ` S${tmdbId.season}E${tmdbId.episode || 1}` : ''}`);
    const mod = getProviderModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const preloaded = {
      title: name,
      year: year ? String(year) : '',
      hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
      fetcher: this.fetcher,
      ctx,
    };

    // One empty retry absorbs transient upstream windows (Atlantic budget
    // guard: skip the retry when the first attempt ate most of the budget).
    const EMPTY_RETRY_MAX = 1;
    const EMPTY_RETRY_DELAY_MS = 1500;
    const EMPTY_RETRY_MAX_FIRST_MS = 7000;

    let streams;
    try {
      const t0 = Date.now();
      let out = await mod.getStreams(tmdbId.id, mediaType0, tmdbId.season || null, tmdbId.episode || null, preloaded);
      for (let attempt = 0; Array.isArray(out) && out.length === 0 && attempt < EMPTY_RETRY_MAX; attempt++) {
        if (Date.now() - t0 > EMPTY_RETRY_MAX_FIRST_MS) {
          console.log(`[Mapple] first attempt took ${Date.now() - t0}ms — skipping empty-retry (client budget)`);
          break;
        }
        await new Promise((r) => setTimeout(r, EMPTY_RETRY_DELAY_MS));
        out = await mod.getStreams(tmdbId.id, mediaType0, tmdbId.season || null, tmdbId.episode || null, preloaded);
      }
      streams = out;
    } catch (e) {
      console.error(`[mapple] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams)) return [];

    const originalLang = await Promise.race([origLangP, new Promise((r) => setTimeout(() => r(''), 9000))]);
    console.log(`[Mapple] provider returned ${streams.length} streams (origLang=${originalLang || '-'})`);
    const langCC = LANG_TO_CC[originalLang];
    const countryCodes = langCC ? [CountryCode.multi, langCC] : [CountryCode.multi];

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
