// src/source/AniPm.js
// ani.pm — anime portal (TV + movies, sub & dub), self-hosted HLS delivery
//
// Task 150 reverse engineering (every step measured live from this egress
// before a single line was written — same evidence-first process as the
// Task 140 Animo port):
//
//   1. TMDB metadata (repo utils) → title / original title / year
//      (+ season air-date year for S2+ matching).
//   2. Search: GET https://ani.pm/api/anime/search?q={q}
//      → {items:[{id (site id), title, native, year, type: "TV"|"Movie",
//         malId, anilistId, episodeCount, subCount, dubCount, season}]}
//      got-scraping, ~0.28s per call; no CF gate, no rate limit observed
//      (burst-measured 3× back-to-back clean).
//   3. Bootstrap: GET /api/anime/playback-bootstrap/{anilist|settlar}/{id}
//         ?ep={n}&lang={sub|dub}
//      → {settlarSelection: "2.<b64url-token>", availability: {sub, dub},
//         effectiveLanguage, skip, anipmPackages, ...}
//      BOTH id families measured: anilist/154587 ✓ and settlar/6351 ✓
//      (anilist id UNDER the settlar source → error, keep the pairs
//      disjoint: anilistId → "anilist", site id → "settlar").
//      Episode numbers are absolute within the entry — movies are ep 1
//      (Demon Slayer Infinity Castle id 8138 ep 1 measured ✓).
//   4. Session: GET /api/anime/settlar/session?selection={sel}
//         &provider=anipm&ep={n}&channel={sub|dub}&telemetry=0
//      → {embedUrl: "https://embed.settlar.io/embed/v1?t=<token>",
//         expiresAt ≈ now + 15 min}   (~0.28s)
//      provider MUST be "anipm" (the site's own default provider list is
//      providers:[{id:"anipm",enabled:!0,order:1}] — "settlar" 400s).
//   5. Embed session: GET https://embed.settlar.io/api/embed/session?t={t}
//      → {kind: "hls", audioLang: "ja"|"en",
//         source: <media.settlar.io signed master m3u8>,
//         subtitles: [{url, label, srclang, default}]}
//      (~0.23s; token minted per-request, invalid-or-expired → 401)
//   6. Playback: media.settlar.io is CF-UA-GATED (full browser UA required;
//      NO Referer needed) AND the signed tokens are IP-BOUND to the minting
//      egress (measured 2026-11-24: a prod-minted token 404s from the
//      sandbox; a sandbox-minted token 200s twice from the sandbox; the
//      session's expiresAt field reads ~6h). The ONLY playable shape is the
//      /proxy whole-tree wrap: nuvioForceHls → /proxy?forceHls=1, the proxy
//      fetches from the SAME egress that minted the token, the buffered GET
//      chain (got-scraping) passes, and every relative child is rewritten.
//      Task 617 MEASURED: the forceHls got HEAD probe stalls the full 60s
//      deadline → 504 from Render (media.settlar.io never answers HEAD —
//      the Task-574 megua / Task-605 indiacdn tarpit class) while got GET
//      passes — src/index.js skips the HEAD probe for this host
//      (isSettlarPayload). NEVER ship the raw master (Task-49 proxyHeaders
//      can't help — the IP binding isn't a header problem).
//      Subtitles: Stremio cannot send UA headers on subtitle fetches →
//      in-source-proxied via /proxy (its default header set IS the passing
//      Chrome UA + got-scraping; session subtitle URLs are direct VTT —
//      200 text/vtt measured through that exact header set).
//      307 re-sign: media.settlar.io answers each master fetch with a 307
//      to a FRESHLY-SIGNED URL on the same host (Location measured) —
//      players follow redirects natively and the effective token life is
//      longer than the minted expiresAt suggests. Subtitle and variant
//      URLs rotate the same way.
//   7. Card validation: the source fetches the master itself and only ships
//      cards whose master returns #EXTM3U (fail-honest — a dead/expired
//      token never becomes a card). Height parsed from the master's
//      RESOLUTION lines (max variant, never a hardcoded guess).
//   8. Token family: embed session expiresAt ≈ mint + 15min → this.ttl 5min
//      (Source.js clamps non-empty caches to ≤15min; 5 keeps stale tokens
//      out of the player while letting refreshes reuse the mint window).

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { Source } from './Source.js';
// Task 390 (audit-cf-run1: got-tier AniPm): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const SITE_URL = 'https://ani.pm';
// Task 617 — the owner's named mirror https://anipm.pk/ — verified live
// 2026-11-24: byte-identical /api/anime responses (same ids, same settlar
// backend, same embed/media hosts). ani.pm's CF challenges are per-call
// (the same URL can 403-challenge one request and pass the next from the
// same egress — measured on the Doraemon resolve where a parallel 3-channel
// burst lost the sub+subhard legs to challenge pages while dub survived).
// The failover is per-call across both mirrors with a sticky winner.
const SITE_URLS = ['https://ani.pm', 'https://anipm.pk'];
const EMBED_BASE = 'https://embed.settlar.io';
// Full Chrome UA — the ONLY header class media.settlar.io accepts (measured).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Delivery channels: sub = Japanese audio + SOFT subs (VTT tracks),
// dub = English audio, subhard = Japanese audio with HARD subs burned in
// (measured 2026-10: settlar session channel=subhard mints a valid embed
// whose master carries ZERO VTT tracks — burned-in subs — while the same
// selection on channel=sub carries the full VTT set).
// The BOOTSTRAP only accepts lang=sub|dub (it selects AUDIO); the delivery
// channel is chosen at the settlar/session hop. subhard therefore bootstraps
// as sub (Japanese audio) and switches channel at session time.
const CHANNELS = ['sub', 'dub', 'subhard'];
const BOOTSTRAP_LANG = { sub: 'sub', dub: 'dub', subhard: 'sub' };

// Search result cache (10min) — the catalog is stable; a resolve does 1-2
// searches, S1E1 and S1E2 hit the same query within a binge session.
const searchCache = new Map();
const SEARCH_TTL = 10 * 60 * 1000;

// TMDB season air-date cache (season → year), 24h — tiny map, bounded.
const seasonYearCache = new Map();
const SEASON_YEAR_TTL = 24 * 60 * 60 * 1000;

async function gsGet(url, headers, timeoutMs = 20000) {
  const { gotScraping } = await import('got-scraping');
  assertPublicProbeEntry(url);
  const res = await gotScraping.get(url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  assertPublicFinalHopUrl(res && res.url);
  return { status: res.statusCode, text: res.body.toString() };
}

const API_HEADERS = {
  'User-Agent': UA,
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5',
  'Referer': SITE_URL + '/',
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

// Task 617 — mirror failover for ani.pm's own site API. Tries the sticky
// winner first, then the other mirror; first object payload wins. Search /
// bootstrap / session all ride this (the settlar embed + media hosts are
// SHARED by both mirrors — no failover needed there).
let siteHint = 0;
async function siteJson(path) {
  for (let attempt = 0; attempt < SITE_URLS.length; attempt++) {
    const idx = (siteHint + attempt) % SITE_URLS.length;
    const site = SITE_URLS[idx];
    const payload = await fetchJson(`${site}${path}`, { ...API_HEADERS, Referer: `${site}/` });
    if (payload && typeof payload === 'object') {
      siteHint = idx;
      return payload;
    }
  }
  return null;
}

// Season air-date year for TMDB shows (drives S2+ search matching) — same
// helper the Animo source uses (ani.pm entries are per-season AniList
// entries, so S2 matching needs the season's own year).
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
  // Task 617 — Unicode-aware: the old [^a-z0-9]+ pattern ANNIHILATED
  // non-Latin titles (ドラえもん → '') and the surviving empty strings then
  // collided in the includes() exact-match check — every Japanese-native
  // candidate auto-scored the +10 exact bonus against every request whose
  // original title was Japanese (measured: Doraemon 65733 — "Doraemon (US)"
  // won 13 vs the real "Doraemon (2005)" 11 and its dub lane shipped as the
  // Doraemon card). \p{L}\p{N} keeps CJK/kana (and accented Latin) intact so
  // native titles compare for real; Latin-only behavior is byte-identical.
  return String(value || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// Long-running flat entries (One Piece: ONE ani.pm entry, anilist 21, 1180
// episodes with sub=1180/dub=1152, seasons folded in) use ABSOLUTE episode
// numbering, while TMDB splits the same show into 20+ saga seasons. Map
// TMDB S{s}E{e} → absolute = sum(ep_counts of TMDB seasons 1..s-1) + e —
// the same proven mapping Anikoto ships (measured live: One Piece
// TMDB S21E1 → abs 892 and S23E25 → abs 1180 both mint sessions; S23E25 is
// the airing-latest episode, which the per-season episode number missed).
// Season 0 (specials) is excluded, matching AniList absolute numbering.
async function absoluteEpisode(fetcher, ctx, tmdbId) {
  const seasonNum = Number(tmdbId?.season) || 1;
  const episodeNum = Number(tmdbId?.episode) || 1;
  if (!tmdbId?.id || seasonNum <= 1) return episodeNum;
  try {
    const details = await fetcher.json(ctx, new URL(
      `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}`
    ));
    let abs = 0;
    for (const s of (details?.seasons || [])) {
      const sn = Number(s.season_number);
      if (!Number.isFinite(sn) || sn <= 0 || sn >= seasonNum) continue;
      abs += Number(s.episode_count) || 0;
    }
    return abs > 0 ? abs + episodeNum : episodeNum;
  } catch {
    return episodeNum;
  }
}

// Flat-entry fallback — when season-aware matching finds nothing for S2+,
// accept the exact-title TV entry that COVERS the requested absolute
// episode (title carries no season marker; entry episodeCount ≥ absolute
// ep). The coverage guard keeps this away from per-season catalogs: a
// wrong flat match on a show whose base entry only holds S1 fails the
// guard and stays an honest zero instead of shipping wrong episodes.
async function findFlatEntry(metadata, seasonNumber, absoluteEp) {
  if (!(seasonNumber > 1) || !absoluteEp) return null;
  const queries = [metadata.title, metadata.originalTitle].filter(Boolean);
  if (queries.length === 0) return null;
  const resultSets = await Promise.all(queries.map(searchCatalog));
  const baseTitles = [metadata.title, metadata.originalTitle].filter(Boolean).map(normalizeTitle);
  let best = null;
  for (const candidate of resultSets.flat()) {
    if (!candidate || candidate.id == null) continue;
    if (String(candidate.type || '').toUpperCase() !== 'TV') continue;
    const titles = [candidate.title, candidate.native].filter(Boolean).map(normalizeTitle);
    if (!titles.some((t) => baseTitles.includes(t))) continue;
    const eps = Number(candidate.episodeCount) || 0;
    if (eps < absoluteEp) continue;
    if (best && (Number(best.episodeCount) || 0) >= eps) continue;
    best = candidate;
  }
  return best;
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

// Candidate scoring — Animo's proven tiering (Task 140, reference-scraper
// thresholds) adapted to ani.pm's fields: titles = [title, native],
// type = "TV"|"Movie", year = the entry's own start year.
function scoreCandidate(candidate, context) {
  const candidateTitles = [candidate.title, candidate.native]
    .filter(Boolean)
    .map(normalizeTitle);

  if (candidateTitles.length === 0) return -1;

  const { baseTitles, mediaType, seasonNumber, year, seasonYear } = context;
  const candidateType = String(candidate.type || '').toUpperCase();

  const isExactMatch = candidateTitles.some((title) => baseTitles.includes(title));
  // Task 617 — title-tier split: a LATIN-title exact is the strong signal;
  // a native-only exact (the candidate matches solely through its Japanese
  // native, which franchise entries SHARE — ドラえもん is both "Doraemon
  // (US)"'s and "Doraemon (2005)"'s native) is weak evidence, below the
  // year-match. Measured: "Doraemon (US)" (native-only exact, year null)
  // outscored the real "Doraemon (2005)" 13 vs 11 and shipped its US dub
  // lane as the Doraemon card.
  const latinExact = Boolean(candidate.title) && baseTitles.includes(normalizeTitle(candidate.title));
  const isPrefixMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.startsWith(base))
  );
  const isPartialMatch = candidateTitles.some((title) =>
    baseTitles.some((base) => title.includes(base) || base.includes(title))
  );

  let score = 0;

  if (mediaType === 'movie') {
    if (isExactMatch) score += latinExact ? 10 : 4;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 2;
    if (candidateType === 'MOVIE') score += 3;
    if (year && candidate.year === year) score += 4;
    return score;
  }

  if (seasonNumber <= 1) {
    if (isExactMatch) score += latinExact ? 10 : 4;
    else if (isPrefixMatch) score += 4;
    else if (isPartialMatch) score += 1;
    if (candidateType === 'TV') score += 3;
    // Task 617: year-equal outranks a shared-native exact (+5 vs +4) — for
    // a one-word franchise title the entry's own start year is the only
    // discriminator between the year-less spin-offs and the real show.
    if (year && candidate.year === year) score += 5;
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
  if (seasonYear && candidate.year === seasonYear) score += 5;
  return score;
}

// Task 617 — named exports for the unit suite (the match contract IS the
// measured wrong-entry fix; task617 pins the Doraemon vectors against it).
export { normalizeTitle, scoreCandidate, buildSearchQueries };

async function searchCatalog(keyword) {
  const key = keyword.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < SEARCH_TTL) return cached.items;
  // Task 617: mirror failover — a challenged mirror answers null and the
  // next mirror serves the same catalog.
  const payload = await siteJson(`/api/anime/search?q=${encodeURIComponent(keyword)}`);
  const items = Array.isArray(payload?.items) ? payload.items : [];
  // Task 461 empty-poison guard (see Animo.js): a flapped search must never
  // pin [] for the full TTL — only real results memoize.
  if (items.length > 0) searchCache.set(key, { items, ts: Date.now() });
  if (searchCache.size > 300) searchCache.clear();
  return items;
}

async function findBestMatch(metadata, mediaType, seasonNumber, seasonYear) {
  const queries = buildSearchQueries(metadata, mediaType, seasonNumber);
  const resultSets = await Promise.all(queries.map(searchCatalog));

  // Dedupe by site id (anilistId can collide across a franchise's entry
  // set only in pathological cases; the site id is always unique here).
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
  let bestScore = 3; // same threshold as the reference (score > 3 ships)

  candidatesById.forEach((candidate) => {
    const score = scoreCandidate(candidate, context);
    if (score > bestScore) {
      bestMatch = candidate;
      bestScore = score;
    }
  });

  return bestMatch;
}

// Resolve one (bootstrap → session → embed-session → master) chain.
// Returns a card-ready object or null. Every hop measured; any non-200 or
// missing token fails the chain honestly (never ships a dead card).
async function resolveChain(channel, bootstrapSource, siteId, episodeNumber) {
  const bootLang = BOOTSTRAP_LANG[channel] || channel;
  // Task 617: mirror failover on both site-API hops (a challenged mirror
  // answers null and the next mirror serves the same selection).
  const boot = await siteJson(
    `/api/anime/playback-bootstrap/${bootstrapSource}/${encodeURIComponent(siteId)}` +
    `?ep=${encodeURIComponent(episodeNumber)}&lang=${bootLang}`
  );
  if (!boot || typeof boot.settlarSelection !== 'string' || !boot.settlarSelection) return null;
  // The bootstrap answers with the audio language it actually served — a dub
  // request on a sub-only episode falls back to sub here; the card must
  // never mislabel that. availability flag must back the requested AUDIO.
  const avail = boot.availability || {};
  if (bootLang === 'dub' && avail.dub === false) return null;
  if (bootLang === 'sub' && avail.sub === false) return null;
  if (boot.effectiveLanguage && boot.effectiveLanguage !== bootLang) return null;
  // Hard-sub availability lives in the bootstrap's per-episode package map
  // ({"1":{sub,dub,subhard}}) — respect it when present (fail-honest: the
  // session hop would 400 on an unavail­able channel anyway).
  if (channel === 'subhard') {
    const pkgEp = boot.anipmPackages && boot.anipmPackages.episodes
      ? boot.anipmPackages.episodes[String(episodeNumber)] : null;
    if (pkgEp && pkgEp.subhard === false) return null;
  }

  const params = new URLSearchParams({
    selection: boot.settlarSelection,
    provider: 'anipm',
    ep: String(episodeNumber),
    channel,
    telemetry: '0',
  });
  // Task 617: session hop rides the same mirror failover (the session API is
  // served by the same site the bootstrap answered from — the sticky hint
  // usually makes this a single dial).
  const session = await siteJson(`/api/anime/settlar/session?${params.toString()}`);
  const embedUrl = session && typeof session.embedUrl === 'string' ? session.embedUrl : null;
  if (!embedUrl) return null;

  let embedToken;
  try {
    embedToken = new URL(embedUrl).searchParams.get('t');
  } catch {
    return null;
  }
  if (!embedToken) return null;

  // Task 390: the embed-session dial target carries the upstream-derived token — entry policy on it too.
  assertPublicProbeEntry(`${EMBED_BASE}/api/embed/session?t=${encodeURIComponent(embedToken)}`);
  const embed = await fetchJson(`${EMBED_BASE}/api/embed/session?t=${encodeURIComponent(embedToken)}`, {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Referer': embedUrl,
  });
  if (!embed || embed.kind !== 'hls' || typeof embed.source !== 'string' || !embed.source) return null;

  // Validate the master AND parse the real height in one fetch (fail-honest).
  const master = await gsGet(embed.source, { 'User-Agent': UA, 'Accept': '*/*' });
  if (master.status !== 200 || !master.text.trim().startsWith('#EXTM3U')) return null;
  let height;
  for (const m of master.text.matchAll(/RESOLUTION=\d+x(\d+)/gi)) {
    const h = parseInt(m[1], 10);
    if (h > (height || 0)) height = h;
  }

  const subtitles = (Array.isArray(embed.subtitles) ? embed.subtitles : [])
    .filter((t) => t && typeof t.url === 'string' && t.url);

  return { channel, masterUrl: embed.source, height, subtitles };
}

export class AniPm extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anipm';
    this.label = 'AniPm';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = SITE_URL;
    this.fetcher = fetcher;
    // Task 617c — NuvioExtractor routing registration (the Task-167 law: a
    // source whose cards carry nuvio* meta MUST self-register or the
    // extractor stage never reads them). MEASURED, three legs: (a) the
    // settlar master tokens are IP-BOUND — a Render-minted token 404s for
    // every OTHER egress (sandbox fetch of a prod-minted master = 404; a
    // sandbox-minted token fetches 200 twice from the same IP, TTL 6h per
    // the session's expiresAt) — so the raw-ship + behaviorHints.proxyHeaders
    // design (DirectStream, the 1.9.419 shape) can NEVER play: the player's
    // residential IP is never the minting egress. (b) The /proxy forceHls
    // wrap STALLED 60s → 504 twice on prod — root-caused to the got HEAD
    // probe (media.settlar.io never answers HEAD from Render — the Task-574
    // megua / Task-605 indiacdn tarpit class), NOT the GET chain: the
    // buffered GET rung is the SAME got-GET transport the source's own
    // validation uses, which passes every resolve. (c) FIX: isSettlarPayload
    // skips the HEAD probe in /proxy (src/index.js, the 574/605 law) and
    // the cards ride nuvioForceHls → /proxy?forceHls=1 whole-tree with the
    // addon's same-egress token. Subtitles stay in-source-proxied.
    this.usesNuvioExtractor = true;
    // media.settlar.io signed URLs live ~15min per the embed session's own
    // field (measured 6h effective on an un-consumed token); 5min keeps
    // stale tokens out of the player (same class as the AniKage/5min
    // families).
    this.ttl = 5 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const metadata = { title: name, originalTitle: originalName, year };

    const seasonYear = await fetchSeasonYear(this.fetcher, ctx, tmdbId, tmdbId.season);
    let anime = await findBestMatch(metadata, mediaType, tmdbId.season, seasonYear);

    // Episode number — season-aware matching picks per-season AniList
    // entries (episode = the per-season number), but long-running flat
    // entries (One Piece) carry ABSOLUTE numbering: when the matched
    // entry's title has no season marker while TMDB splits S2+, map to
    // the TMDB season-sum absolute episode. If the matched entry doesn't
    // cover that absolute episode, try the flat-entry fallback before
    // failing honest.
    const seasonNum = Number(tmdbId.season) || 1;
    let episodeNumber = mediaType === 'movie' ? 1 : Number(tmdbId.episode) || 1;
    if (mediaType === 'tv' && seasonNum > 1) {
      const marked = anime && buildSeasonPattern(seasonNum).test(normalizeTitle(anime.title || ''));
      if (anime && !marked) {
        episodeNumber = await absoluteEpisode(this.fetcher, ctx, tmdbId);
        const eps = Number(anime.episodeCount) || 0;
        if (episodeNumber > eps) {
          const flat = await findFlatEntry(metadata, seasonNum, episodeNumber);
          if (!flat) return [];
          anime = flat;
        }
      } else if (!anime) {
        episodeNumber = await absoluteEpisode(this.fetcher, ctx, tmdbId);
        anime = await findFlatEntry(metadata, seasonNum, episodeNumber);
        if (!anime) return [];
      }
    }

    // Honest-zero guard — findBestMatch returns null when the title has no
    // ani.pm entry (every non-anime movie, and unmatched TV). Dereferencing
    // anime below without this check threw "Cannot read properties of null
    // (reading 'anilistId')" on movie ids (Task 262 audit caught it live on
    // Inception); the TV path above returns early but this movie path
    // reached here unguarded.
    if (!anime) return [];

    // anilistId path is primary (measured ✓); the site-id path is the
    // fallback for entries where ani.pm has no anilist mapping yet.
    const bootstrapSource = anime.anilistId != null ? 'anilist' : 'settlar';
    const siteId = bootstrapSource === 'anilist' ? anime.anilistId : anime.id;

    // Task 617 — chains run SEQUENTIALLY with one retry per channel. The
    // measured failure class: the old Promise.all burst fired 3 bootstraps +
    // 3 sessions + 3 embeds concurrently and ani.pm's CF challenged the
    // burst (HTML pages for sub+subhard while dub survived) — consistently
    // 1 card instead of 3 on the Doraemon resolve. Sequential (~1.2s per
    // healthy chain) plus the per-call mirror failover keeps every channel
    // inside the lane budget; a dead channel retries ONCE (the challenge
    // class is per-call, not per-title) and then fails honest.
    const chains = [];
    for (const channel of CHANNELS) {
      let r = await resolveChain(channel, bootstrapSource, siteId, episodeNumber).catch(() => null);
      if (!r) {
        r = await resolveChain(channel, bootstrapSource, siteId, episodeNumber).catch(() => null);
      }
      chains.push(r);
    }

    const results = [];
    const seen = new Set();
    for (const r of chains) {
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
    const { channel, masterUrl, height, subtitles } = resolved;

    let parsed;
    try { parsed = new URL(masterUrl); } catch { return null; }

    const isDub = channel === 'dub';
    const isHard = channel === 'subhard';
    const channelLabel = isDub ? 'DUB' : isHard ? 'HARD' : 'SUB';
    const audioLabel = isDub ? 'English (DUB)' : isHard ? 'Japanese (HARD SUB)' : 'Japanese (SUB)';

    // Subtitle tracks ship in-source-proxied (/proxy sends the passing
    // Chrome UA + got-scraping; Stremio cannot send UA on subtitle fetches).
    let subTracks = [];
    try {
      const hostUrl = new URL(ctx.hostUrl);
      subTracks = (subtitles || [])
        .filter((t) => t && typeof t.url === 'string' && t.url)
        .slice(0, 12)
        .map((t) => {
          const label = String(t.label || t.srclang || 'Subtitle').trim() || 'Subtitle';
          const lang = String(t.srclang || t.label || 'en').toLowerCase().slice(0, 8) || 'en';
          const subProxy = new URL('/proxy', hostUrl);
          subProxy.searchParams.set('url', t.url);
          return { id: lang, url: subProxy.href, lang, label };
        });
    } catch { /* no hostUrl — ship without subs */ }

    return {
      url: parsed,
      format: Format.hls,
      requestHeaders: { 'User-Agent': UA },
      // Task 617c — the master MUST ride /proxy: the settlar tokens are
      // IP-BOUND (a Render-minted token 404s from any other egress —
      // measured live; the player's residential IP can never play the raw
      // URL no matter what headers it sends). nuvioForceHls wraps
      // /proxy?forceHls=1 — the proxy fetches from the SAME egress that
      // minted the token (valid) and whole-tree rewrites the relative
      // children; the HEAD probe is skipped for this host in src/index.js
      // (the measured Task-574/605 tarpit law). requestHeaders stay on the
      // result for the meta record; the wrap makes them moot.
      meta: {
        nuvioForceHls: true,
        countryCodes: isDub
          ? [CountryCode.multi, CountryCode.en]
          : [CountryCode.multi, CountryCode.ja],
        title: `${title} — [AniPm ${channelLabel}] ${height ? `${height}p ` : ''}${audioLabel}`,
        sourceId: this.id,
        sourceLabel: this.label,
        serverName: `AniPm ${channelLabel}`,
        audioLabel: isDub ? 'English' : 'Japanese',
        ...(height && { height }),
        ...(subTracks.length > 0 && { subtitles: subTracks }),
      },
    };
  }
}
