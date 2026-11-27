// src/source/NikaStream.js
// nikastream.blog — anime with sub + dub audio (Task 221 rewrite)
//
// ─── UPSTREAM CHANGE (Task 221, 2026-10-09) ─────────────────────────────────
// The old Anivexa aggregator backend (anivexa-api.sudeepdon119.workers.dev)
// stopped returning providers entirely (Task 217 battery: "Providers with
// episodes:" empty ×11 for weeks) — but the SITE kept playing (user-verified
// on One Piece). The site's own js/episode.js?v=22 shows why: nikastream.blog
// moved to the nika-anikoto-api Cloudflare Worker, whose /api/resolve does an
// AniKoto catalog match (title + anilistId + ep) and returns per-language
// megaplay.buzz embed URLs. The site's own server picker (PaHe/ASTA/Nika/TEK)
// all land on the same embeds.
//
// This source now:
//   1. Resolves TMDB → title (+ cached AniList id for match strength)
//   2. Calls the worker resolve (see src/nuvio/nikastream.cjs for the API)
//   3. Ships sub + dub megaplay embed cards — the Megaplay extractor expands
//      them to real HLS (quality + multi-subtitle tracks) at play time, the
//      same proven path as AnimeLover's rai server and 2Dhive/AniDoor cards.
//
// Enriched metadata: [SUB]/[DUB] audio tags drive the Audio country-code
// lines; serverName stamps "AniKoto SUB/DUB" so {stream.server}/
// {meta.serverName} render a real identity instead of junk.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
// Task 394 (audit-cf-run1 same-class residue — got-tier tail): the AniList
// GraphQL rung dialed bare. Entry name+DNS policy before the socket, final-hop
// check on the adopted response (fixed operator host — the assert makes the
// policy explicit and refuses DNS-rebinding-class answers; a refusal lands in
// the existing catch → miss cache, the rung's existing failure path).
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'nikastream.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[nikastream] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// ── AniList bridge (same shape as AnimeLover's, module-cached) ──────────────
// The worker resolve takes anilistId as a MATCH HINT. Resolving it here once
// per title (24h cache) keeps matching strong without burning AniList quota —
// the shared-egress rate-limit lesson from AnimeLover (Task 221).
const ANILIST_TTL_HIT = 24 * 60 * 60 * 1000;
const ANILIST_TTL_MISS = 10 * 60 * 1000;
const _anilistCache = new Map(); // `${name}|${season}` → { hit, id, ts }
// r19 audit fix: TTL-on-read but never evicted — cap on set (Task-189 doctrine).
const _anilistCache_MAX = 400;

async function resolveAniListId(name, season) {
  const baseName = String(name || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  const cacheKey = `${baseName}|${season || 1}`;
  const cached = _anilistCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < (cached.hit ? ANILIST_TTL_HIT : ANILIST_TTL_MISS)) {
    return cached.hit ? cached.id : null;
  }
  try {
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry('https://graphql.anilist.co'); // Task 394: policy before the socket
    const r = await gotScraping({
      url: 'https://graphql.anilist.co',
      method: 'POST',
      json: {
        query: `query ($search: String) { Page(perPage: 8) { media(search: $search, type: ANIME,
                format_in: [TV, TV_SHORT, ONA, OVA, MOVIE]) { id format title { romaji english } } } }`,
        variables: { search: Number(season) > 1 ? `${baseName} Season ${season}` : baseName },
      },
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Accept: 'application/json' },
      throwHttpErrors: false,
      timeout: { request: 15000 },
    });
    assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
    if (r.statusCode === 200) {
      const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
      const hit = media.find((m) => m.format === 'TV') || media[0];
      if (hit?.id) {
        while (_anilistCache.size >= _anilistCache_MAX) _anilistCache.delete(_anilistCache.keys().next().value);
      _anilistCache.set(cacheKey, { hit: true, id: hit.id, ts: Date.now() });
        return hit.id;
      }
    }
  } catch { /* fall through to miss cache */ }
  while (_anilistCache.size >= _anilistCache_MAX) _anilistCache.delete(_anilistCache.keys().next().value);
      _anilistCache.set(cacheKey, { hit: false, ts: Date.now() });
  return null;
}

export class NikaStream extends Source {
  constructor(fetcher) {
    super();
    this.id = 'nikastream';
    this.label = 'NikaStream';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = 'https://nikastream.blog';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000; // 10min
    // Task 221: the megaplay embed cards are expanded by the Megaplay
    // extractor at play time (host-matched) — no nuvio routing flag needed.
    this.tags = ['Anime', 'Sub+Dub', '1080p', 'Subtitles'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const isSeries = Boolean(tmdbId.season);
    const title = name + (isSeries ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const anilistId = await resolveAniListId(name, tmdbId.season || 1);
    const mediaType = isSeries ? 'tv' : 'movie';

    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          title: name,
          anilistId,
        }),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 40000))),
      ]);
    } catch (e) {
      console.error(`[nikastream] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Dedupe by URL, keep per-language identity for the audio line.
    const candidates = [];
    const seenUrls = new Set();
    for (const s of streams) {
      if (!s || typeof s.url !== 'string' || !s.url.startsWith('http')) continue;
      if (seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);
      candidates.push(s);
    }
    if (!candidates.length) return [];

    const built = buildStreamResults({
      streams: candidates.map((s) => ({
        url: s.url,
        quality: '1080p',
        title: `${title} [NikaStream AniKoto ${s.subDub}] 1080p WEB-DL x264 ${s.subDub === 'DUB' ? 'English' : 'Japanese'}`,
        name: `NikaStream - AniKoto ${s.subDub}`,
      })),
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja],
      ctx,
    });

    // Re-attach per-card audio identity after the canonical build pass
    // (sub = Japanese audio, dub = English audio) + server identity stamp.
    for (const r of built) {
      const m = candidates.find((s) => s.url === r.url.href);
      if (!m) continue;
      const isDub = m.subDub === 'DUB';
      r.meta.countryCodes = isDub
        ? [CountryCode.multi, CountryCode.en]
        : [CountryCode.multi, CountryCode.ja];
      r.meta.serverName = `AniKoto ${m.subDub}`;
    }

    console.log(`[nikastream] ${title} → ${built.length} card(s) (sub+dub megaplay embeds, anilist ${anilistId || 'n/a'})`);
    return built;
  }
}
