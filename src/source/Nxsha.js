// src/source/Nxsha.js — NxSHA (nxsha.space) — movies/series/anime
//
// nxsha.space is a TMDB-keyed streaming hub with an AES-encrypted embed API.
// Its rive-citadel server emits per-language DIRECT HLS masters — verified
// 200 from datacenter egress with zero special headers (Task 111). See
// src/nuvio/nxsha.cjs for the reverse-engineered protocol and the server
// keep/exclude evidence (nitro 403 / mbox 429 / bkl-blast DNS-dead).
//
// Cards: one per audio language ("English", "Hindi", "Japanese", …), 720p
// upstream. SERIES/ANIME semantics: Japanese = [SUB] (original audio; the
// universal subtitle layer attaches language SRTs), all other languages =
// [DUB] cards — the user's anime sub+dub requirement, satisfied in-band.
// Routing: masters answer with any/no headers → direct play.
// Auto-sync: `usesNuvioExtractor` self-registers routing in sourceRegistry
// (Task 110 mechanism) — provider orders, sources list, tags, status kinds
// and extractor routing all pick the source up from this one file + one
// createSources() entry.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, withRetryOnEmpty } from './nuvioHelpers.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'nxsha.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[nxsha] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

export class Nxsha extends Source {
  constructor(fetcher) {
    super();
    this.id = 'nxsha';
    this.label = 'NxSHA';
    this.contentTypes = ['movie', 'series']; // anime rides the TV path (TMDB)
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://nxsha.space';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000;
    // Task 110/111 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', 'Multi-Audio', 'Subtitles', 'Anime Sub+Dub'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // nxsha's API is keyed by the numeric TMDB id — no search/match step.
    // fetcher+ctx ride the descriptor so the provider can route through the
    // addon's Fetcher (got-scraping CF fallback — strongest transport).
    const descriptor = { title: name, year, tmdbId: String(tmdbId.id), fetcher: this.fetcher, ctx };

    let streams;
    try {
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 24000, tag: 'nxsha' },
        ),
        new Promise(r => setTimeout(() => r(null), 25000)),
      ]);
    } catch (e) {
      console.error(`[nxsha] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enrichedStreams = streams.map(s => ({
      url: s.url,
      quality: s.quality,
      title: s.title,
      name: s.name,
      // Verified direct play: the rive-citadel masters answer 200/206 with
      // any/no headers (same img1.*.com CDN family as castle) — skip the
      // resolver's generic img1\. /proxy hop via directPreferred (Task 110
      // semantics), so devices stream straight from the CDN.
      directPreferred: true,
      _height: s._height,
      _lang: s._lang,
      _isDub: s._isDub,
    }));

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    for (const r of results) {
      const matched = enrichedStreams.find(s => s.url === (r.url && r.url.href));
      if (!matched) continue;
      if (matched._height) r.meta.height = matched._height;
      if (matched._lang) r.meta.serverName = matched._lang;
      if (matched._isDub !== undefined) {
        r.meta.isMultiAudio = true;
        r.meta.audioLang = matched._lang;
        r.meta.isDub = matched._isDub;
      }
    }

    console.log(`[nxsha] ${results.length} playable stream(s)`);
    return results;
  }
}
