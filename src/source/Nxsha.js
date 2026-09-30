// src/source/Nxsha.js — NxSHA (nxsha.space) multi-server aggregator — movies/series/anime
//
// nxsha.space is a TMDB-keyed streaming hub with an AES-encrypted embed API
// exposing 34 upstream servers (16 flagged web_support) plus an
// /api/subtitles endpoint serving multi-language OpenSubtitles download
// links for every title (Task 112 full RE + live validation evidence in
// src/nuvio/nxsha.cjs).
//
// Cards: per-language/per-server DIRECT HLS and direct-file MKV/MP4 cards
// from every server whose media passes the curl sniff (up to 4K — 2160p
// verified on the vidking/moviesdrive classes; per-server cap 6, total 60).
// SERIES/ANIME semantics: Japanese/original audio → [SUB] cards, explicit
// dub labels → [DUB], multi-language labels → multi-audio cards (the user's
// anime sub+dub requirement, in-band).
// Subtitles: the title's OpenSubtitles tracks (up to 40 languages, verified
// 200 SRT) attach to ALL cards — multi-language subtitle files for all.
// Routing: masters answer with any/no headers → direct play
// (directPreferred — Task 110 semantics).
// Auto-sync: `usesNuvioExtractor` self-registers routing in sourceRegistry
// (Task 110 mechanism) — provider orders, sources list, tags, status kinds
// and extractor routing all pick the source up from this one file + one
// createSources() entry.
// Transport: curl → got-scraping → plain fetch ladder inside the scraper
// (user directive; TLS-fingerprint gates block node's handshake where curl
// passes — measured on the nitro CDN class).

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
    // Task 110/112 auto-sync flags (read by createSources → sourceRegistry):
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '4K', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Anime', 'Anime Sub+Dub'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isTv = Boolean(tmdbId.season);
    const title = name + (isTv ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // nxsha's API is keyed by the numeric TMDB id — no search/match step.
    const descriptor = { title: name, year, tmdbId: String(tmdbId.id) };

    let streams;
    try {
      // Task 113: budgets raised to cover the bounded hubcloud resolution
      // phase (deadline 26s inside the scraper; retry-if-empty only fires
      // below maxTotalMs/2 = 14.5s, so an empty full-deadline round never
      // pays a second attempt).
      streams = await Promise.race([
        withRetryOnEmpty(
          () => mod.getStreams(descriptor, isTv ? 'tv' : 'movie', tmdbId.season || null, tmdbId.episode || null),
          { maxTotalMs: 29000, tag: 'nxsha' },
        ),
        new Promise(r => setTimeout(() => r(null), 31000)),
      ]);
    } catch (e) {
      console.error(`[nxsha] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Task 143 — fail-honest ship-time validation. Production evidence (warm
    // prod round, device-like fetch of every card): NxSHA's server fleet is a
    // mixed bag RIGHT NOW — VidPi/4k-Hublink/Ophm answer fine, while Prvibd /
    // Multi-blue / Nitro 403 with full Cloudflare challenge pages and AwsPly /
    // some Ophm 404 — AND at least one host (i-arch-*.luxki440das.com) serves
    // browser TLS fingerprints but 404s the curl/ffmpeg family the player
    // actually uses. The probe therefore mirrors the DEVICE: plain undici
    // fetch + curl UA. Each card URL must answer <400 with a non-empty body
    // right now or it does not ship. Bounded: one parallel wave, 10s per
    // fetch, 13s overall deadline (same contract as the other Task 143 waves).
    const validateUrl = async (u) => {
      try {
        const res = await fetch(u, {
          headers: { 'User-Agent': 'curl/8.7.1', Accept: '*/*', Range: 'bytes=0-65535' },
          redirect: 'follow',
          signal: AbortSignal.timeout(10000),
        });
        if (res.status >= 400) return false;
        // bounded read — never buffer a full body
        const reader = res.body.getReader();
        const { value } = await reader.read();
        try { reader.cancel().catch(() => {}); } catch {}
        return !!value && value.length > 0;
      } catch { return false; }
    };
    const validated = await Promise.race([
      Promise.all(streams.map(async (s) => ({ s, alive: s.url ? await validateUrl(s.url) : false }))),
      new Promise(r => setTimeout(() => r(null), 13000)),
    ]);
    let aliveStreams;
    if (validated === null) {
      console.log('[nxsha] validation wave deadline hit — dropping all cards this round');
      aliveStreams = [];
    } else {
      aliveStreams = validated.filter(v => v.alive).map(v => v.s);
      const dropped = streams.length - aliveStreams.length;
      if (dropped > 0) console.log(`[nxsha] ship-time validation dropped ${dropped}/${streams.length} dead card(s)`);
    }
    if (aliveStreams.length === 0) return [];

    const enrichedStreams = aliveStreams.map(s => ({
      url: s.url,
      quality: s.quality,
      title: s.title,
      name: s.name,
      size: s.size,
      // Multi-language OpenSubtitles subtitle FILES ride on every card
      ...(Array.isArray(s.subtitles) && s.subtitles.length > 0 && { subtitles: s.subtitles }),
      // Direct play: validated masters/files answer 200/206 with any/no
      // headers — directPreferred skips the resolver's generic /proxy hop
      // (Task 110 semantics).
      directPreferred: true,
      _height: s._height,
      _lang: s._lang,
      _isDub: s._isDub,
      _isMulti: s._isMulti,
      _server: s._server,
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
      if (matched._server) r.meta.serverName = matched._server;
      if (matched._lang) r.meta.audioLang = matched._lang;
      if (matched._isMulti || (matched._lang && /,/.test(matched._lang))) r.meta.isMultiAudio = true;
      if (matched._isDub !== undefined && matched._lang) {
        r.meta.isDub = matched._isDub;
      }
      if (matched.subtitles) r.meta.subtitles = matched.subtitles;
    }

    console.log(`[nxsha] ${results.length} playable stream(s)`);
    return results;
  }
}
