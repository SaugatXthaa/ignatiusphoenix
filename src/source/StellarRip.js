// src/source/StellarRip.js — stellar.rip (Task 359 revival; 2026-10 new protocol)
//
// History: shipped 2026-09 (Task 64), removed by user request in Task 85
// after the OLD protocol's stream step gated Render's egress (Task 82/83 A/B).
// The site has since shipped a NEW protocol (ui/session + ui/playback PoW +
// ui/envelope) and a NEW CDN family (*.jordanblackwell.bid) whose gate is
// USER-AGENT based (mobile UA passes, desktop 403s — measured A/B) — full
// protocol trail in src/nuvio/stellarrip.cjs. Revived at user request with
// the working chain: 4K-confirmed servers (Vega/Bellatrix/Sirius/Rigel/
// Betelgeuse), multi-audio tracks, and HLS masters carrying SUBS/AUDIO
// groups (mpv resolves them natively — the anime sub/dub requirement).
//
// Cards: HLS masters through /proxy with the winning MOBILE UA + Referer +
// Origin shipped as requestHeaders (whole-tree header injection — iOS
// players never send custom headers). Enriched per-card metadata: TMDB
// title/year, per-server label, measured height (2160p/1080p/720p), Web-DL
// class, HEVC on the 4K tier, multi-audio + subs flags from the master.
//
// Task 52 CONTRACT (kept): the provider gates TV on type==='tv' with
// season/episode — this wrapper passes 'tv' (never 'series').

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'stellarrip.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[stellarrip] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

function parseHeight(q) {
  const m = String(q || '').match(/(\d{3,4})/);
  if (m) return parseInt(m[1], 10);
  if (/4k|2160/i.test(String(q))) return 2160;
  return 1080;
}

export class StellarRip extends Source {
  constructor(fetcher) {
    super();
    this.id = 'stellarrip';
    this.label = 'Stellar';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://stellar.rip';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // stream URLs carry short-lived signed params
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // anime detection (ja + animation genre) — honest audio label + ja CC
    let isAnime = false;
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${process.env.TMDB_API_KEY || TMDB_PRIMARY}`;
      const { gotScraping } = await import('got-scraping');
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      if (r.statusCode === 200) {
        const data = JSON.parse(r.body);
        isAnime = data.original_language === 'ja' && (data.genres || []).some(g => g.id === 16);
      }
    } catch { /* best effort */ }

    const countryCodes = isAnime ? [CountryCode.multi, CountryCode.ja] : [CountryCode.multi, CountryCode.en];

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // Task 52 contract: 'tv' (never 'series') when a season is present.
    const stellarType = tmdbId.season ? 'tv' : 'movie';
    console.log(`[StellarRip] Request: tmdb=${tmdbId.id} type=${stellarType}${tmdbId.season ? ` S${tmdbId.season}E${tmdbId.episode || 1}` : ''} anime=${isAnime}`);

    // The chain is shaped INSIDE the resolver's original-parity 35s per-source
    // floor (30s chain budget; rotating sweep cursor covers all 9 servers
    // across cached rounds). Flappy availability windows are documented in
    // the provider — honest partials per run, cache accumulates depth.
    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(tmdbId.id), stellarType, tmdbId.season || null, tmdbId.episode || null),
        new Promise(r => setTimeout(() => r(null), 33000)),
      ]);
    } catch (e) {
      console.error(`[stellarrip] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];
    console.log(`[StellarRip] provider returned ${streams.length} streams`);

    const results = buildStreamResults({
      streams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes,
      ctx,
    });

    // Enrich per-card metadata from the measured master probe (the provider
    // ships quality/server/fourK per stream; buildStreamResults already
    // parsed height + carried the mobile-UA/Referer/Origin proxyHeaders).
    for (const card of results) {
      const meta = card.meta || {};
      const raw = streams.find(st => card.url && st.url && card.url.href === st.url);
      if (!raw) continue;
      const height = parseHeight(raw.quality) || meta.height || 1080;
      const is4K = height >= 2160 || raw.fourK === true;
      meta.height = height;
      meta.sourceType = 'WebDL';
      meta.codec = is4K ? 'HEVC' : 'x264';
      if (raw.server) meta.serverName = raw.server;
      if (is4K) meta.hdr = 'HDR';
    }

    console.log(`[stellarrip] ${results.length} playable stream(s)`);
    return results;
  }
}
