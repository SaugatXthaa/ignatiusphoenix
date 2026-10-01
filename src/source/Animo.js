// src/source/Animo.js
// 4animo.xyz — anime portal (movies + series, sub & dub) via the kryzox API
//
// Task 140 reverse engineering (user-supplied scraper, every step re-probed
// live from this egress before a single line was written):
//
//   1. TMDB metadata (repo utils) → title / original title / year
//      (+ season air-date year for S2+ matching).
//   2. Search: GET https://api.kryzox.xyz/anime/search?keyword={q}&page=1&limit=20
//      → {data:[{id, titles:{english,romaji}, type: MOVIE|TV, season_year}]}
//      Plain fetch works here (measured 200), got-scraping used uniformly.
//   3. Episodes: GET https://api.kryzox.xyz/anime/{id}/episodes
//      → {data:[{id, number, ani:"{anilistId}/{ep}", embed_id, sub:bool, dub:bool}]}
//   4. Embeds on https://cdn.4animo.xyz (CF-gated — plain fetch 403
//      "Just a moment...", got-scraping with a Chrome header set passes,
//      measured):
//        a-1  /embed/a-1/{episode.id}/{audio}
//        s-1  /embed/s-1/{episode.embed_id}/{audio}
//        hd-1 /embed/hd-1/ani/{episode.ani}/{audio}   (when episode.ani)
//        hd-2 /embed/hd-2/ani/{episode.ani}/{audio}   (when episode.ani)
//      audio ∈ {sub (Japanese + subs), dub (English)} — both shipped.
//   5. Embed page carries getSources?t={token} →
//      GET /stream/getSources?t={token} (Referer: embed page URL)
//      → {sources:[{file}], tracks:[{file,label,kind}]}
//      file is a RELATIVE /p?t={token} URL → https://cdn.4animo.xyz/p?t=…
//   6. The /p?t= master IS header-gated AND tarpits Render's /proxy path:
//      measured live — header-free plain fetch → 403; got-scraping
//      sequential fetch (the source's own validation) → 200 #EXTM3U from
//      BOTH sandbox and prod egress; the /proxy forceHls HEAD+GET path →
//      NEVER responds (>180s, prod measured). curl (Stremio's libcurl
//      fingerprint) + Referer → 200. So cards ship the RAW master URL +
//      requestHeaders.Referer (the per-embed page URL) — DirectStream
//      passes them through and StreamResolver turns them into
//      behaviorHints.proxyHeaders: the PLAYER's own IP fetches the whole
//      HLS tree with the Referer (§C#19 datacenter-hostile class — never
//      /proxy them from Render). Subtitle /p?t= files ship as
//      in-source-proxied URLs — the no-hls proxy path measured 206 VTT
//      in <1s on prod (Stremio cannot send headers on subtitle fetches).
//   7. Card validation: the source fetches the master itself and only ships
//      cards whose master returns #EXTM3U (fail-honest — a dead token never
//      becomes a card). Real height parsed from the master's RESOLUTION
//      (never a hardcoded guess); the Task 137 metaProbe refines
//      bandwidth/codec per card at resolution time.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { findCountryCodes, iso639FromCountryCode } from '../utils/language.js';
import { Source } from './Source.js';

const API_BASE = 'https://api.kryzox.xyz';
const CDN_BASE = 'https://cdn.4animo.xyz';
const SITE_URL = 'https://4animo.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Server label map (site's own naming, from the user-supplied scraper)
const SERVER_LABELS = { 'hd-1': 'HD-1', 'hd-2': 'HD-2', 'a-1': 'A-1', 's-1': 'S-1' };
const AUDIO_TYPES = ['sub', 'dub']; // sub = Japanese audio + subs, dub = English

// TMDB season air-date cache (season → year), 24h — tiny map, bounded.
const seasonYearCache = new Map();
const SEASON_YEAR_TTL = 24 * 60 * 60 * 1000;

async function gsGet(url, headers, timeoutMs = 20000) {
  const { gotScraping } = await import('got-scraping');
  const res = await gotScraping.get(url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString() };
}

const API_HEADERS = {
  'User-Agent': UA,
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5',
  'Referer': SITE_URL + '/',
  'Origin': SITE_URL,
};

const EMBED_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.7',
};

async function fetchJson(url, headers = API_HEADERS) {
  try {
    const res = await gsGet(url, headers);
    if (res.status !== 200) return null;
    return JSON.parse(res.text);
  } catch {
    return null;
  }
}

// Season air-date year for TMDB shows (drives S2+ search matching).
async function fetchSeasonYear(fetcher, ctx, tmdbId, seasonNumber) {
  if (!tmdbId?.season || seasonNumber == null || seasonNumber <= 1) return null;
  const key = `${tmdbId.id}:${seasonNumber}`;
  const cached = seasonYearCache.get(key);
  if (cached && Date.now() - cached.ts < SEASON_YEAR_TTL) return cached.year;
  try {
    const details = await fetcher.json(ctx, new URL(
      `https://api.themoviedb.org/3/tv/${tmdbId.id}/season/${seasonNumber}?api_key=${TMDB_PRIMARY}`
    ));
    const year = details?.air_date ? parseInt(String(details.air_date).slice(0, 4), 10) || null : null;
    seasonYearCache.set(key, { year, ts: Date.now() });
    if (seasonYearCache.size > 500) seasonYearCache.clear();
    return year;
  } catch {
    return null;
  }
}

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function buildSearchQueries(metadata, mediaType, seasonNumber) {
  const queries = [metadata.title, metadata.originalTitle].filter(Boolean);
  if (mediaType === 'tv' && seasonNumber > 1) {
    queries.push(`${metadata.title} season ${seasonNumber}`);
  }
  return Array.from(new Set(queries));
}

function buildSeasonPattern(seasonNumber) {
  const ordinals = { 1: '1st', 2: '2nd', 3: '3rd' };
  const ordinal = ordinals[seasonNumber] || `${seasonNumber}th`;
  return new RegExp(
    `(season ${seasonNumber}\\b|\\b${ordinal} season|part ${seasonNumber}\\b|\\b${seasonNumber}$)`
  );
}

// Candidate scoring — ported from the user-supplied reference scraper
// (title match tiering + type + year + season awareness; exact thresholds
// preserved so matching behaves exactly as measured on the reference).
function scoreCandidate(candidate, context) {
  const candidateTitles = [
    candidate.titles && candidate.titles.english,
    candidate.titles && candidate.titles.romaji,
  ]
    .filter(Boolean)
    .map(normalizeTitle);

  if (candidateTitles.length === 0) return -1;

  const { baseTitles, mediaType, seasonNumber, year, seasonYear } = context;
  const candidateType = String(candidate.type || '').toUpperCase();

  const isExactMatch = candidateTitles.some((title) => baseTitles.includes(title));
  const isPrefixMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.startsWith(base))
  );
  const isPartialMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.includes(base) || base.includes(title))
  );

  let score = 0;

  if (mediaType === 'movie') {
    if (isExactMatch) score += 10;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 2;
    if (candidateType === 'MOVIE') score += 3;
    if (year && candidate.season_year === year) score += 4;
    return score;
  }

  if (seasonNumber <= 1) {
    if (isExactMatch) score += 10;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 1;
    if (candidateType === 'TV') score += 3;
    if (year && candidate.season_year === year) score += 4;
    if (candidateTitles.some((title) => /season [2-9]\b|\b[2-9](nd|rd|th) season/.test(title))) {
      score -= 4;
    }
    return score;
  }

  const seasonPattern = buildSeasonPattern(seasonNumber);
  if (candidateTitles.some((title) => seasonPattern.test(title))) score += 8;
  if (isPrefixMatch) score += 3;
  else if (isPartialMatch) score += 1;
  if (isExactMatch) score -= 5;
  if (candidateType === 'TV') score += 2;
  if (seasonYear && candidate.season_year === seasonYear) score += 5;
  return score;
}

async function searchCatalog(keyword) {
  const payload = await fetchJson(
    `${API_BASE}/anime/search?keyword=${encodeURIComponent(keyword)}&page=1&limit=20`
  );
  if (Array.isArray(payload)) return payload;
  return payload && Array.isArray(payload.data) ? payload.data : [];
}

async function findBestMatch(metadata, mediaType, seasonNumber, seasonYear) {
  const queries = buildSearchQueries(metadata, mediaType, seasonNumber);
  const resultSets = await Promise.all(queries.map(searchCatalog));

  const candidatesById = new Map();
  resultSets.flat().forEach((candidate) => {
    if (candidate && candidate.id != null && !candidatesById.has(candidate.id)) {
      candidatesById.set(candidate.id, candidate);
    }
  });

  const context = {
    mediaType,
    seasonNumber: seasonNumber || 1,
    year: metadata.year,
    seasonYear,
    baseTitles: [metadata.title, metadata.originalTitle].filter(Boolean).map(normalizeTitle),
  };

  let bestMatch = null;
  let bestScore = 3; // reference threshold (4 - 1)

  candidatesById.forEach((candidate) => {
    const score = scoreCandidate(candidate, context);
    if (score > bestScore) {
      bestMatch = candidate;
      bestScore = score;
    }
  });

  return bestMatch;
}

async function fetchEpisodes(animeId) {
  const payload = await fetchJson(`${API_BASE}/anime/${animeId}/episodes`);
  const list = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.data) ? payload.data : []);
  return list.filter((episode) => episode && episode.id != null && episode.number != null);
}

function selectEpisode(episodes, mediaType, episodeNumber) {
  if (mediaType === 'movie') {
    return episodes.slice().sort((a, b) => a.number - b.number)[0];
  }
  return episodes.find((episode) => episode.number === Number(episodeNumber));
}

function buildEmbedTargets(episode, audioType) {
  const targets = [
    { server: 'a-1', url: `${CDN_BASE}/embed/a-1/${episode.id}/${audioType}?k=1&autoPlay=1&skipIntro=1&skipOutro=1` },
    {
      server: 's-1',
      url: `${CDN_BASE}/embed/s-1/${episode.embed_id || episode.id}/${audioType}?k=1&autoPlay=1&skipIntro=1&skipOutro=1`,
    },
  ];

  if (episode.ani) {
    ['hd-1', 'hd-2'].forEach((server) => {
      targets.push({
        server,
        url: `${CDN_BASE}/embed/${server}/ani/${episode.ani}/${audioType}?k=1&autoPlay=1&skipIntro=1&skipOutro=1`,
      });
    });
  }

  return targets;
}

function toAbsoluteCdnUrl(path) {
  return path.startsWith('http') ? path : `${CDN_BASE}/${String(path).replace(/^\/+/, '')}`;
}

function resolveTrackLabel(track) {
  return String(track.label || track.lang || track.language || track.srclang || track.name || '').trim();
}

function subtitleLangCode(label) {
  const text = String(label || '').trim();
  if (!text) return 'en';
  const ccs = findCountryCodes(text);
  for (const cc of ccs) {
    const iso = iso639FromCountryCode(cc);
    if (iso) return iso;
  }
  return text.toLowerCase().slice(0, 8) || 'en';
}

// Task 150 — deadline-bounded mint. The resolver races every source at 35s
// and DISCARDS everything when it fires: partial results never ship and
// never reach the per-source cache. Upstream latency creep (animo cold mint
// 5.8s at Task 144 → 29.6s isolated at Task 150) made the full 4-batch mint
// overrun that cap on every round — probe: 0 animo cards in /stream while
// /debug/source/animo shipped 8 on the same prod egress. The batch loop now
// races a self-deadline anchored at handle start: when it fires, the source
// RESOLVES with the chains that completed (complete cards only — each
// chain's resolve is atomic) and abandons the stragglers. Fast upstreams
// still mint everything (deadline > full-mint time); slow rounds ship
// partial cards that the 5min per-source cache then serves on refresh.
// Task 150b: default tuned 15s → 20s (user ask: raise first-response card
// count) — more of the 4 batches land inside the window on slow rounds while
// still resolving well inside the resolver's 35s race cap.
const MINT_DEADLINE_MS = Math.max(2_000, parseInt(process.env.ANIMO_MINT_DEADLINE_MS, 10) || 20_000);
// Task 151b (aggregate-zero fix, prod-measured): batch 1 is the make-or-break
// wave. The old 5s grace raced batch 1 out under 0.1-CPU contention
// (pre-mint 8-10s + chains 12s+) → mint resolved [] → Source.js empty-cache
// ladder (15s→60s→5min) locked animo out of EVERY aggregate refresh for
// minutes while /debug/source (cache-bypassed) showed 8 cards. Batch 1 is
// now awaited up to 25s — still inside the resolver's 35s race — so its
// completion SHIPS in-round AND populates the per-source cache; batches 2+
// stay deadline-bounded as before. A hung upstream resolves [] at 25s (the
// resolver discards it; nothing caches except the short empty ladder).
const FIRST_BATCH_GRACE_MS = 25_000;

export async function mintBatches(chains, runChain, handleT0, deadlineMs = MINT_DEADLINE_MS) {
  const done = [];
  for (let i = 0; i < chains.length; i += 2) {
    const remaining = deadlineMs - (Date.now() - handleT0);
    if (i > 0 && remaining <= 0) break; // deadline fired — ship what we have
    const batch = chains.slice(i, i + 2);
    const wait = i === 0 ? Math.max(remaining, FIRST_BATCH_GRACE_MS) : remaining;
    const settled = await Promise.race([
      Promise.all(batch.map(runChain)),
      new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), Math.max(wait, 1));
        if (t && typeof t === 'object' && t.unref) t.unref();
      }),
    ]);
    if (settled === null) break; // batch overran the deadline — abandon it
    done.push(...settled);
  }
  return done;
}

// Resolve one embed target end-to-end. Returns a card-ready object or null.
// Every step measured: page (got-scraping passes CF) → getSources token →
// master /p?t= fetch → #EXTM3U validation (fail-honest).
async function resolveEmbed(hostUrl, target, audioType) {
  const embedResponse = await gsGet(target.url, EMBED_HEADERS);
  if (embedResponse.status !== 200) return null;

  const tokenMatch = embedResponse.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
  if (!tokenMatch) return null;

  const requestHeaders = {
    'User-Agent': UA,
    'Accept': '*/*',
    'Referer': target.url,
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
  };

  const sourcesResponse = await gsGet(`${CDN_BASE}/stream/getSources?t=${tokenMatch[1]}`, requestHeaders);
  if (sourcesResponse.status !== 200) return null;
  if (sourcesResponse.text.includes('invalid token')) return null;

  let sources;
  try {
    sources = JSON.parse(sourcesResponse.text);
  } catch {
    return null;
  }

  const masterPath = sources && sources.sources && sources.sources[0] && sources.sources[0].file;
  if (!masterPath) return null;

  const masterUrl = toAbsoluteCdnUrl(masterPath);
  const masterResponse = await gsGet(masterUrl, requestHeaders);
  if (masterResponse.status !== 200) return null;
  if (!masterResponse.text.trim().startsWith('#EXTM3U')) return null;

  // Real resolution from the master playlist — never a hardcoded guess.
  let height;
  const resMatch = masterResponse.text.match(/RESOLUTION=\d+x(\d+)/i);
  if (resMatch) height = parseInt(resMatch[1], 10);

  // Subtitle tracks (measured: 9 tracks on a-1 sub) — only the sub audio
  // embeds carry them; dub embeds' tracks are thumbnails/irrelevant.
  const subtitles = audioType === 'sub'
    ? (sources.tracks || [])
        .filter(track => track && track.file && !/thumbnail/i.test(String(track.kind || '')))
        .map(track => {
          const label = resolveTrackLabel(track) || 'Subtitle';
          const lang = subtitleLangCode(label);
          const subProxy = new URL('/proxy', hostUrl);
          subProxy.searchParams.set('url', toAbsoluteCdnUrl(track.file));
          subProxy.searchParams.set('referer', target.url);
          return {
            id: lang.slice(0, 8),
            url: subProxy.href,
            lang,
            label,
          };
        })
    : [];

  return { target, audioType, masterUrl, height, subtitles };
}

export class Animo extends Source {
  constructor(fetcher) {
    super();
    this.id = 'animo';
    this.label = 'Animo';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = SITE_URL;
    this.fetcher = fetcher;
    // /p?t= playback tokens are per-page-load (getSources token family) —
    // same short-lived-token class as AniKage. 3min keeps stale tokens out
    // of the player without hammering the upstream on refreshes.
    this.ttl = 3 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const handleT0 = Date.now(); // Task 150: mint deadline anchor
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const metadata = { title: name, originalTitle: originalName, year };

    const seasonYear = await fetchSeasonYear(this.fetcher, ctx, tmdbId, tmdbId.season);
    const anime = await findBestMatch(metadata, mediaType, tmdbId.season, seasonYear);
    if (!anime) return [];

    const episodes = await fetchEpisodes(anime.id);
    if (!episodes.length) return [];

    const selectedEpisode = selectEpisode(episodes, mediaType, tmdbId.season ? tmdbId.episode : 1);
    if (!selectedEpisode) return [];

    // Ship BOTH audios the site offers (rule: sub + dub always, every
    // working server) — episode.sub/episode.dub flag what exists upstream.
    const audioTypes = AUDIO_TYPES.filter((audio) =>
      audio === 'sub' ? selectedEpisode.sub !== false : selectedEpisode.dub === true
    );
    if (!audioTypes.length) return [];

    // Host URL for /proxy construction is passed through to the resolvers.

    // Resolve server × audio chains in batches of 2 — paced minting is
    // rate-limit friendly, and resolveEmbed's own master validation drops
    // dead sessions before they can become cards (provider backends flap
    // independently — Task 140 A/B measurement).
    const chains = audioTypes.flatMap((audioType) =>
      buildEmbedTargets(selectedEpisode, audioType).map((target) => ({ audioType, target }))
    );
    // Task 150: mintBatches keeps the pace-2 scheduling but races the
    // self-deadline — handleInternal now always resolves inside the
    // resolver's 35s race (see mintBatches comment for the 0-card failure).
    const resolved = await mintBatches(
      chains,
      ({ audioType, target }) => resolveEmbed(ctx.hostUrl, target, audioType).catch(() => null),
      handleT0
    );

    const results = [];
    const seen = new Set();
    for (const r of resolved) {
      if (!r) continue;
      const card = this.buildCard(ctx, title, r);
      if (!card) continue;
      const key = card.url.href;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(card);
    }
    return results;
  }

  buildCard(ctx, title, resolved) {
    const { target, audioType, masterUrl, height, subtitles } = resolved;

    // Task 150 CONTRACT CHANGE (measured): the cdn.4animo.xyz worker now
    // IP-BINDS /p?t= tokens to the minting egress. A master minted on prod
    // answers 200 to prod (validation proves it every round) but 400
    // "Missing url" to any other IP (sandbox curl + the player's device IP)
    // — so the old device-direct + proxyHeaders contract can no longer play.
    // The card therefore ships through OUR /proxy with hls=1: the proxy
    // fetches master + every rewritten variant from the minting egress, and
    // the Task 150 /proxy patch skips the forceHls HEAD that tarpitted on
    // this host (measured: plain GET 206 @0.7s vs forceHls stall >25s).
    let parsed;
    try { parsed = new URL(masterUrl); } catch { return null; }

    const proxyUrl = new URL('/proxy', ctx.hostUrl);
    proxyUrl.searchParams.set('url', parsed.href);
    proxyUrl.searchParams.set('referer', target.url);
    proxyUrl.searchParams.set('hls', '1');

    const isDub = audioType === 'dub';
    const audioLabel = isDub ? 'English (DUB)' : 'Japanese (SUB)';
    const serverLabel = SERVER_LABELS[target.server] || target.server.toUpperCase();

    return {
      url: proxyUrl,
      format: Format.hls,
      meta: {
        countryCodes: isDub
          ? [CountryCode.multi, CountryCode.en]
          : [CountryCode.multi, CountryCode.ja],
        title: `${title} — [Animo ${serverLabel}] ${height ? `${height}p ` : ''}${audioLabel}`,
        sourceId: this.id,
        sourceLabel: this.label,
        serverName: `${serverLabel} ${isDub ? 'DUB' : 'SUB'}`,
        audioLabel: isDub ? 'English' : 'Japanese',
        ...(height && { height }),
        // Keep the raw master reachable for diagnostics (debug route full=1
        // still slices r.url — the proxy url — but meta keeps the origin).
        masterUrl: parsed.href,
        ...(subtitles.length > 0 && { subtitles }),
      },
    };
  }
}
