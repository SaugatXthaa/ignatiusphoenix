// src/source/AsianTV.js
// asiantv1.lol — Asian dramas / movies / shows (HK TVB, K-drama, C-drama, anime)
//
// Reverse-engineered live from this egress before a single line was written
// (every claim below measured 2026-10-30):
//
//   1. asiantv1.lol is a Vue SPA over a plain JSON API (Express + Cloudflare,
//      no challenge — plain fetch 200; got-scraping used uniformly anyway).
//   2. TMDB metadata (repo utils) → title / original title / year.
//   3. Search: GET /api/movies?search={q}&limit=20
//      → {total, movies:[{id, title, englishTitle, originalTitle, otherTitle,
//         year, type, country, episodes:[{id,name}]}]}
//      Site `type` values: 'single' (movie) | 'series' | 'show' | 'anime'.
//   4. Detail: GET /api/movies/{id} → full record incl. episodes[] (numeric
//      names, "padded" format, "Full" for movies; dramas number CONTINUOUSLY
//      across seasons — TMDB S2 → absolute episode number, see below).
//   5. Episode: GET /api/episodes/{episodeId}
//      → {episode:{id, name, servers:[{langId, langName, eId}]}}
//      Each server = one DUB/LANGUAGE variant (e.g. Cantonese, Mandarin).
//   6. Mirrors: GET /api/ep/{eId}
//      → [{name, videourl, videotype}] — the site's full server list. Measured
//      families:
//        - 'CDN'/'TK'/'HLS'  → drive.asiantv1.lol/drive/<b64>.html — a p2p
//          (hls.js + p2p-media-loader + artplayer) wrapper page whose module
//          script references /img/<hash>/master.m3u8 of the SAME hash the
//          direct mirrors below carry. Same underlying stream.
//        - 'CDN #2'/'HLS #2' → drive.asiantv1.lol/img/<hash>/hdplay.m3u8 —
//          DIRECT media playlist (227-834 #EXTINF segs of 6-10s, VOD). The
//          sibling /img/<hash>/master.m3u8 carries the RESOLUTION ladder
//          (measured: 1920x1080 and 1280x720 variants across 12 titles —
//          h264+aac+timed_id3 verified by ffprobe; no 2160p exists upstream
//          TODAY, but height is parsed live from the playlist so a future 4K
//          rendition would surface automatically — never a hardcoded guess).
//        - 'Hydrax'          → vb.asiantv1.lol/hydrax.html#<b64> → iframe
//          playhydrax.com/?v=<b64> — measured "Video not found" (fragment
//          token dead; streams are WebSocket-delivered). NOT extractable.
//        - 'STREAM'          → hglink.to/e/<id> — JS-packed loader shell
//          (main.js 71KB obfuscated, no plain API calls). NOT extractable.
//        - 'Other'           → empty videourl. Nothing to resolve.
//      Per the user rule "don't add if it doesn't work", only the DIRECT
//      family ships; the drive .html wrappers are resolved (page → master
//      path) purely as a fallback source of the same hash so a future mirror
//      pointing at a DIFFERENT hash would still ship, deduped by hash.
//   7. Playability of the shipped family (all measured):
//      - hdplay/master m3u8: 200 application/vnd.apple.mpegurl, CORS
//        access-control-allow-origin: *, NO Referer/UA gating (200 plain).
//      - Segments: dianNN.sbs/hp/proxy/dv/<hash>/thumb-*.html.png — real
//        MPEG-TS (0x47 sync byte at the 188-byte cadence, ffprobe: h264
//        1920x1080/1280x720 + AAC), 200 with access-control-allow-origin: *,
//        no headers needed. → cards ship the RAW master URL, no /proxy, no
//        requestHeaders, DirectStream passes through untouched.
//   8. Subtitles: NO in-band tracks anywhere (EXT-X-MEDIA TYPE=SUBTITLES
//      scanned on 3 playlists: 0; vendor player JS carries no subtitle
//      config). Cards therefore carry none of their own — the resolver's
//      universal injection (granite/natsuki/subtitlecat/OpenSubtitles by
//      TMDB id, merged into EVERY card) provides the subtitle experience.
//   9. Card validation: the master playlist is fetched per resolve and only
//      #EXTM3U+EXT-X-STREAM-INF responses become cards (fail-honest).

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { Source } from './Source.js';

const API_BASE = 'https://asiantv1.lol';
// Task 663: the drive host ROTATED upstream (measured 2026-12-07: /api/ep
// mirrors now serve from drive.asiantv.autos — wrapper pages AND the direct
// /img/<hash>/hdplay.m3u8 entries; master.m3u8 on the new host byte-verified
// #EXTM3U + RESOLUTION=1280x720). The strict hostname gate classified every
// mirror 'dead' and the source went silent-zero while the API chain stayed
// fully alive. Accept both hosts — old stays for back-compat.
const DRIVE_HOSTS = new Set(['drive.asiantv1.lol', 'drive.asiantv.autos']);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const API_HEADERS = {
  'User-Agent': UA,
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.5',
  'Referer': `${API_BASE}/`,
};

const PAGE_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Referer': `${API_BASE}/`,
};

async function gsGet(url, headers, timeoutMs = 12000) {
  const { gotScraping } = await import('got-scraping');
  const res = await gotScraping.get(url, {
    headers,
    timeout: { request: timeoutMs },
    throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString() };
}

async function fetchJson(url, headers = API_HEADERS) {
  try {
    const res = await gsGet(url, headers);
    if (res.status !== 200) return null;
    return JSON.parse(res.text);
  } catch {
    return null;
  }
}

// ── Title matching ──────────────────────────────────────────────────────────

function normalizeTitle(value) {
  return String(value || '')
    .toLowerCase()
    // Site appends language tags in parens/brackets: "… (Cantonese)",
    // "… (Mandarin)", "[Cantonese] " — drop them so TMDB titles match exact.
    .replace(/[\[(][^\])]*(cantonese|mandarin|dubbed|subbed|cantoneise)[^\])]*[\])]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function candidateTitles(m) {
  return [m.title, m.englishTitle, m.originalTitle, m.otherTitle]
    .filter(Boolean)
    .map(normalizeTitle)
    .filter(Boolean);
}

// Site country → repo CountryCode (audio origin hint for the card).
const COUNTRY_TO_CODE = {
  korea: CountryCode.ko,
  'south korea': CountryCode.ko,
  'hong kong': CountryCode.zh,
  china: CountryCode.zh,
  taiwan: CountryCode.zh,
  japan: CountryCode.ja,
};

function scoreCandidate(candidate, context) {
  const titles = candidateTitles(candidate);
  if (titles.length === 0) return -1;

  const { baseTitles, mediaType, seasonNumber, year } = context;
  const siteType = String(candidate.type || '').toLowerCase();
  const typeMatches = mediaType === 'movie'
    ? siteType === 'single'
    : siteType === 'series' || siteType === 'show' || siteType === 'anime';

  const isExact = titles.some((t) => baseTitles.includes(t));
  const isPrefix = titles.some((t) => baseTitles.some((b) => t.startsWith(b) && t !== b));
  const isPartial = titles.some((t) =>
    baseTitles.some((b) => t.includes(b) || b.includes(t)) && !isExact && !isPrefix
  );

  let score = 0;
  if (isExact) score += 10;
  else if (isPrefix) score += 4;
  else if (isPartial) score += 2;

  if (typeMatches) score += 3;
  else if (mediaType === 'movie' && (siteType === 'series' || siteType === 'show')) score -= 2;

  if (year && candidate.year) {
    const diff = Math.abs(Number(candidate.year) - Number(year));
    if (diff === 0) score += 4;
    else if (diff <= 1) score += 2;
  }

  // S2+ landing on a "Season 1"-only entry is the classic wrong-match —
  // season-aware titles earn the Animo bonus, bare S1 continuations lose.
  if (mediaType === 'tv' && seasonNumber > 1) {
    if (/season\s*[2-9]|\b[2-9](nd|rd|th) season|第\s*[2-9]\s*季/.test(
      titles.join(' ') + ' ' + String(candidate.title || '')
    )) score += 8;
    if (isExact && !/season\s*[2-9]/.test(String(candidate.title || ''))) score -= 5;
  } else if (mediaType === 'tv' && seasonNumber === 1) {
    if (/season\s*[2-9]/.test(String(candidate.title || ''))) score -= 4;
  }

  return score;
}

async function searchAsianTV(keyword) {
  const payload = await fetchJson(`${API_BASE}/api/movies?search=${encodeURIComponent(keyword)}&limit=20`);
  return payload && Array.isArray(payload.movies) ? payload.movies : [];
}

function findBestMatch(candidatesById, context) {
  let best = null;
  let bestScore = 4; // require at least an exact-ish or strongly typed match
  candidatesById.forEach((candidate) => {
    const score = scoreCandidate(candidate, context);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  });
  return best;
}

// ── Episode selection ───────────────────────────────────────────────────────

function episodeNumber(name) {
  const m = String(name || '').match(/^(\d{1,4})/);
  return m ? parseInt(m[1], 10) : null;
}

// TMDB seasons 1..S-1 cumulative episode count → absolute episode number
// (drama sites number continuously across seasons; "padded" names parse the
// same). One TMDB call per show, cached 24h, size-bounded.
const seasonOffsetCache = new Map();
const SEASON_OFFSET_TTL = 24 * 60 * 60 * 1000;

async function fetchSeasonOffsets(fetcher, ctx, tmdbId) {
  const key = String(tmdbId.id);
  const cached = seasonOffsetCache.get(key);
  if (cached && Date.now() - cached.ts < SEASON_OFFSET_TTL) return cached.map;
  const map = new Map();
  try {
    const details = await fetcher.json(ctx, new URL(
      `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}`
    ));
    let cumulative = 0;
    const seasons = (details && Array.isArray(details.seasons) ? details.seasons : [])
      .slice().sort((a, b) => (a.season_number || 0) - (b.season_number || 0));
    for (const s of seasons) {
      const n = s.season_number || 0;
      if (n >= 1) map.set(n, cumulative);
      cumulative += s.episode_count || 0;
    }
  } catch { /* offsets unavailable — plain-number fallback still applies */ }
  seasonOffsetCache.set(key, { map, ts: Date.now() });
  if (seasonOffsetCache.size > 500) seasonOffsetCache.clear();
  return map;
}

async function selectEpisode(fetcher, ctx, movie, tmdbId) {
  const episodes = Array.isArray(movie.episodes) ? movie.episodes.filter((e) => e && e.id != null) : [];
  if (episodes.length === 0) return null;

  // Movie ('single'): the one "Full" entry.
  if (!tmdbId.season) return episodes[0];

  const wanted = tmdbId.episode;
  if (wanted == null) return null;

  // S1 → the episode number IS the name. S2+ → absolute number first
  // (continuous drama numbering), then the bare number as fallback.
  const wantedNumbers = new Set([wanted]);
  if (tmdbId.season > 1) {
    const offsets = await fetchSeasonOffsets(fetcher, ctx, tmdbId);
    const offset = offsets.get(tmdbId.season);
    if (offset) wantedNumbers.add(offset + wanted);
  }

  for (const n of wantedNumbers) {
    const hit = episodes.find((e) => episodeNumber(e.name) === n);
    if (hit) return hit;
  }
  return null;
}

// ── Mirror resolution ───────────────────────────────────────────────────────

// A mirror entry classifies into exactly one of:
//   { kind: 'direct', masterUrl } — /img/<hash>/hdplay.m3u8 in the response
//   { kind: 'page',   pageUrl }   — /drive/<b64>.html wrapper (resolves to
//                                   the master path inside its module script)
//   { kind: 'dead' }              — Hydrax ("Video not found" measured),
//                                   hglink (JS-packed shell measured), Other
//                                   (empty url) — per the user rule these are
//                                   NOT shipped.
function classifyMirror(mirror) {
  const raw = String((mirror && mirror.videourl) || '').trim();
  if (!raw) return { kind: 'dead' };

  let url;
  try { url = new URL(raw); } catch { return { kind: 'dead' }; }

  if (DRIVE_HOSTS.has(url.hostname)) {
    if (/^\/img\/[a-f0-9]+\/hdplay\.m3u8$/.test(url.pathname)) {
      const master = new URL(raw);
      master.pathname = url.pathname.replace(/hdplay\.m3u8$/, 'master.m3u8');
      return { kind: 'direct', masterUrl: master.href };
    }
    if (/^\/drive\/[A-Za-z0-9=_-]+\.html$/.test(url.pathname)) {
      return { kind: 'page', pageUrl: raw };
    }
    return { kind: 'dead' };
  }
  // vb.asiantv1.lol (Hydrax), hglink.to (STREAM) and any other host family:
  // measured non-extractable — see header §6. Never shipped.
  return { kind: 'dead' };
}

// drive/<b64>.html wrapper → /img/<hash>/master.m3u8?dType=&v=5&i=99&j=11
async function resolvePageMaster(pageUrl) {
  try {
    const res = await gsGet(pageUrl, PAGE_HEADERS, 10000);
    if (res.status !== 200) return null;
    const m = res.text.match(/\/img\/([a-f0-9]+)\/(master|hdplay)\.m3u8[^"'\\]*/);
    if (!m) return null;
    return {
      hash: m[1],
      // Task 663: rewrite against the PAGE's own origin — the wrapper host
      // rotated (drive.asiantv.autos) and the old constant rewrote masters
      // onto the old host (dead mirrors). Origin-based works for both hosts.
      masterUrl: `${new URL(pageUrl).origin}${m[0]}`,
    };
  } catch {
    return null;
  }
}

// Validate one master playlist (fail-honest) and parse the real height.
async function validateMaster(masterUrl) {
  try {
    const res = await gsGet(masterUrl, PAGE_HEADERS, 12000);
    if (res.status !== 200) return null;
    const text = res.text.trim();
    if (!text.startsWith('#EXTM3U')) return null;
    if (!text.includes('#EXT-X-STREAM-INF')) return null;

    let height;
    const heights = Array.from(text.matchAll(/RESOLUTION=\d+x(\d+)/gi))
      .map((m) => parseInt(m[1], 10))
      .filter((n) => n > 0);
    if (heights.length > 0) height = Math.max(...heights);

    return { height };
  } catch {
    return null;
  }
}

// ── Source ──────────────────────────────────────────────────────────────────

export class AsianTV extends Source {
  constructor(fetcher) {
    super();
    this.id = 'asiantv';
    this.label = 'AsianTV';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.zh, CountryCode.ko];
    this.baseUrl = API_BASE;
    this.fetcher = fetcher;
    // Master playlists are CF-cached (pl-cache HIT, max-age=600) and the
    // /img/<hash> paths are stable per eId — but language servers rotate
    // (dead eIds happen); 15min keeps the roster honest.
    this.ttl = 15 * 60 * 1000;
    // Configure-UI classification (Task 110 auto-sync — instance-declared).
    // Task 416: the 'Asian' tag routes the status monitor's probe basket to
    // the asian pool — this source serves Asian dramas/movies ONLY, and the
    // general western basket structurally zeroed every sweep (status painted
    // "down" while the chain delivered Squid Game on prod).
    this.tags = ['Asian', 'HLS', '1080p', 'Direct', 'Series', 'Subtitles'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    if (mediaType === 'tv' && !tmdbId.episode) return [];

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // ── Search (title + original title; season-qualified for S2+) ──
    const queries = [name, originalName].filter(Boolean);
    if (mediaType === 'tv' && tmdbId.season > 1) {
      queries.push(`${name} season ${tmdbId.season}`);
    }
    const resultSets = await Promise.all(
      Array.from(new Set(queries)).map(searchAsianTV)
    );
    const candidatesById = new Map();
    resultSets.flat().forEach((m) => {
      if (m && m.id != null && !candidatesById.has(m.id)) candidatesById.set(m.id, m);
    });
    if (candidatesById.size === 0) return [];

    const match = findBestMatch(candidatesById, {
      baseTitles: [name, originalName].filter(Boolean).map(normalizeTitle),
      mediaType,
      seasonNumber: tmdbId.season || 1,
      year,
    });
    if (!match) return [];

    // ── Episode chain: detail → episode → /api/episodes → language servers ──
    // NOTE: the episodes[] embedded in the DETAIL response carry {id, name}
    // only — the language servers[] live exclusively on the dedicated
    // /api/episodes/{episodeId} endpoint (measured).
    const detail = await fetchJson(`${API_BASE}/api/movies/${match.id}`);
    if (!detail || !detail.movie) return [];
    const selected = await selectEpisode(this.fetcher, ctx, detail.movie, tmdbId);
    if (!selected) return [];

    const episodeRes = await fetchJson(`${API_BASE}/api/episodes/${selected.id}`);
    const servers = ((episodeRes && episodeRes.episode && episodeRes.episode.servers) || [])
      .filter((s) => s && s.eId != null);
    if (servers.length === 0) return [];

    // ── Mirrors per language, batches of 2 (paced, rate-limit friendly) ──
    const country = COUNTRY_TO_CODE[String(detail.movie.country || '').toLowerCase()] || CountryCode.multi;

    const resolveServer = async (server) => {
      try {
        const mirrors = await fetchJson(`${API_BASE}/api/ep/${server.eId}`);
        if (!Array.isArray(mirrors)) return null;

        const resolved = [];
        const pages = [];
        for (const m of mirrors) {
          const c = classifyMirror(m);
          if (c.kind === 'direct') resolved.push({ masterUrl: c.masterUrl, serverName: m.name });
          else if (c.kind === 'page') pages.push(c.pageUrl);
        }
        // Wrapper pages only contribute when the direct family came up empty
        // for this language (same hash measured) — never extra fetches otherwise.
        if (resolved.length === 0 && pages.length > 0) {
          for (const pageUrl of pages.slice(0, 2)) {
            const page = await resolvePageMaster(pageUrl);
            if (page) resolved.push({ masterUrl: page.masterUrl, serverName: 'HLS' });
          }
        }
        if (resolved.length === 0) return null;

        // Validate + dedupe by img hash (CDN #2 / HLS #2 / wrappers share it).
        const seenHashes = new Set();
        const cards = [];
        for (const r of resolved) {
          let hash = null;
          try {
            hash = new URL(r.masterUrl).pathname.split('/')[2];
          } catch { continue; }
          if (seenHashes.has(hash)) continue;
          const verdict = await validateMaster(r.masterUrl);
          if (!verdict) continue;
          seenHashes.add(hash);
          cards.push({
            url: new URL(r.masterUrl),
            format: Format.hls,
            meta: {
              countryCodes: [CountryCode.multi, country],
              title: `${title} — [AsianTV ${server.langName || 'Server'}] ${verdict.height ? `${verdict.height}p` : ''}`.replace(/ \] $/, ']'),
              sourceId: this.id,
              sourceLabel: this.label,
              serverName: String(server.langName || r.serverName || 'Server'),
              ...(verdict.height && { height: verdict.height }),
              ...(verdict.height >= 2160 && { is4K: true }),
            },
          });
        }
        return cards;
      } catch {
        return null;
      }
    };

    const results = [];
    for (let i = 0; i < servers.length; i += 2) {
      const batch = servers.slice(i, i + 2);
      const settled = await Promise.all(batch.map(resolveServer));
      for (const cards of settled) {
        if (Array.isArray(cards)) results.push(...cards);
      }
      if (results.length >= 4) break; // language roster cap — the site ships 1-2 languages per episode
    }
    return results;
  }
}
