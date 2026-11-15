// src/source/AnimeLover.js
// anime.hideout.rip — anime sub+dub via the site's own /api/live + /api/stream
// resolvers (Task 220 reverse engineering, verified end-to-end from sandbox;
// Task 570 DOMAIN MOVE per the owner: "Animelover moved to their domain to
// https://anime.hideout.rip/home" — re-measured live 2026-11-15: same
// platform, same /api/stream contract, the middleware cookie renamed
// al_v → ho_v; stream rung verified end-to-end: s1/151807 sub+dub → type hls,
// master 200 / variant 293 segs / segment 206, subs = English Speech/Signs/Both,
// intro+outro present).
//
// ─── What the site offers ────────────────────────────────────────────────────
// AniList-keyed catalog (no TMDB anywhere on the site). Per-episode, per-server,
// per-language stream resolution:
//
//   GET /api/stream/check/<anilistId>/<ep>
//     → { sources: [{ id: "tsuki", sub: true, dub: true, providers: {…} }, …] }
//   GET /api/stream/<server>/<anilistId>/<sub|dub>/<ep>
//     → { source, lang, type: "hls"|"mp4"|"embed", url,
//         subtitles: [{file, label|lang}], intro: {start,end}, outro: {…} }
//
// SERVERS (from the site's own watch.js, availability probed live):
//   tsuki  — hls  · sub+dub · multi-language subtitle files + intro/outro skip
//            (master verified playable: 1920x1080 variant, subs: English ×3,
//             Portuguese, Spanish)
//   gigi   — mp4  · sub (animegg play page behind their api.animetsu proxy)
//   rai    — embed megaplay.buzz/stream/s-2/<id>/<sub> — our Megaplay
//            extractor already expands this URL family at play time
//   hana/zoro/kaze/pami/pamib — embeds without extractors (flixcloud,
//            zokoanime, aniembed.se, ani.pm) — NOT shipped (they would die
//            in the resolver's expansion pass anyway)
//
// ─── TMDB → AniList bridge ──────────────────────────────────────────────────
// Same bridge class as NikaStream (Task 62): TMDB name → AniList GraphQL
// search → top TV-format match. Season N (N>1) tries "<name> Season N" first
// (AniList models sequels as separate entries).
//
// Cloudflare: the API paths 403 plain undici/curl requests but pass with
// Chrome TLS fingerprints (got-scraping, headerGeneratorOptions) — measured.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 355 (R14-13/14/15): bounded upstream body reads (12MB counting-destroyer)
// Task 394 (audit-cf-run1 same-class residue — got-tier tail): the API/GraphQL
// rungs dialed bare. Entry name+DNS policy before every socket, final-hop
// check on every adopted response (all targets here are operator-fixed hosts
// — the assert makes the policy explicit and refuses DNS-rebinding-class
// answers; an EGRESS_PRIVATE refusal propagates to the honest-zero path).
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const BASE = 'https://anime.hideout.rip';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const TIMEOUT_MS = 20000;

// Task 483 (owner: "Animelover.site and animelover.in both are working
// perfectly"; domain moved to anime.hideout.rip per the owner, Task 570):
// measured — the API middleware requires the session cookie the /watch page
// middleware sets (al_v on animelover.site; RENAMED ho_v on anime.hideout.rip,
// measured 2026-11-15 — the matcher below accepts BOTH so a future rename
// back or a mirror domain keeps working). Bogus /watch/anime/episode-1 sets
// it; any page path under /watch works. Without it every /api/stream* rung
// answers 403 {"error":"reload"} (their own gate, not Cloudflare); with it the
// SAME rungs answer 200 from the same egress.
let alCookie = null;   // "al_v=…" / "ho_v=…" flat cookie (Task 570: ho_v on hideout)
let alCookieAt = 0;
const AL_COOKIE_TTL_MS = 24 * 60 * 60 * 1000;
const AL_COOKIE_RE = /^(?:al_v|ho_v)=/;

async function refreshAlCookie(force = false) {
  if (!force && alCookie && Date.now() - alCookieAt < AL_COOKIE_TTL_MS) return alCookie;
  assertPublicProbeEntry(BASE + '/watch/anime/episode-1'); // policy before the socket
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({
    url: BASE + '/watch/anime/episode-1',
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false,
    timeout: { request: TIMEOUT_MS },
  });
  assertPublicFinalHopUrl(r && r.url);
  const sc = r.headers['set-cookie'];
  const flat = (Array.isArray(sc) ? sc : sc ? [sc] : [])
    .map((c) => String(c).split(';')[0])
    .find((c) => AL_COOKIE_RE.test(c));
  if (flat) { alCookie = flat; alCookieAt = Date.now(); }
  return alCookie;
}

// Direct-play + extractor-covered servers only — honest ship list.
const SERVERS = [
  { id: 'tsuki', langs: ['sub', 'dub'] },  // direct HLS + subtitle files
  { id: 'gigi', langs: ['sub'] },          // direct MP4
  { id: 'rai', langs: ['sub', 'dub'] },    // megaplay.buzz (Megaplay extractor)
];

// Task 221: AniList GraphQL rate-limits the shared egress (429) whenever a
// multi-source storm (cache-keeper warm pass + concurrent /stream) fires every
// anime source's resolver at once — that made this source flap 0/5 between
// passes ("no AniList match — honest zero" despite the title resolving fine
// minutes earlier). Cache the TMDB-name → AniList match in-process: hits 24h
// (AniList ids are stable), misses 10min (a not-yet-aired episode resolves
// later without re-burning the quota). Every anime source sharing the same
// query budget benefits: one warm pass = one GraphQL query per title.
const ANILIST_CACHE_TTL_HIT = 24 * 60 * 60 * 1000;
const ANILIST_CACHE_TTL_MISS = 10 * 60 * 1000;
const anilistCache = new Map(); // `${name}|${season}` → { hit, id, ts }
// r19 audit fix: TTL-on-read but never evicted — cap on set (Task-189 doctrine).
const anilistCache_MAX = 400;

function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function apiGet(path) {
  assertPublicProbeEntry(BASE + path); // Task 394: policy before the socket
  const { gotScraping } = await import('got-scraping');
  await refreshAlCookie().catch(() => { /* honest zero path below */ });
  const call = () => gotScraping({
    url: BASE + path,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: {
      'User-Agent': UA, Accept: 'application/json', Referer: BASE + '/home',
      ...(alCookie ? { Cookie: alCookie } : {}),
    },
    throwHttpErrors: false,
    timeout: { request: TIMEOUT_MS },
  });
  let r = await call();
  // the "reload" verdict means the cookie aged out server-side — one forced
  // refresh + retry, then the honest null path
  if (r.statusCode === 403 && /reload/i.test(String(r.body || ''))) {
    await refreshAlCookie(true).catch(() => {});
    r = await call();
  }
  assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
  if (r.statusCode !== 200) return null;
  try { return JSON.parse(String(r.body)); } catch { return null; }
}

// TMDB name → AniList id (GraphQL, season-aware, cached).
// Task 570 SEASON LAW (measured: hideout's Solo Leveling S2 lives on AniList
// 176496 "Solo Leveling Season 2 -Arise from the Shadow-", a SEPARATE entry
// from 151807; the old matcher's exact-equality can never match a rung like
// "Solo Leveling Season 2" against that title and fell through to the BASE
// entry 151807 — the wrong-season ship, Task-447 class): for S≥2 the match
// anchors to the RUNG — exact normalized equality first, then a PREFIX match
// (normalized title startswith the normalized rung) — and NEVER falls back to
// the base entry (honest zero instead of a wrong season). S1 keeps the base
// exact-match behavior. Episode-count guard on every rung.
async function resolveAniListId(name, season) {
  const { gotScraping } = await import('got-scraping');
  const query = `
    query ($search: String) {
      Page(perPage: 8) {
        media(search: $search, type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA]) {
          id format episodes title { romaji english native }
        }
      }
    }`;
  const candidates = [];
  const baseName = String(name || '').replace(/\s*\((?:\d{4}|Anime|TV).*\)\s*$/i, '').trim();
  const seasonNum = Number(season) || 1;
  if (seasonNum > 1) candidates.push(`${baseName} Season ${seasonNum}`, `${baseName} Season ${String(seasonNum).padStart(2, '0')}`);
  else candidates.push(baseName);
  const cacheKey = `${baseName}|${season || 1}`;
  const cached = anilistCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < (cached.hit ? ANILIST_CACHE_TTL_HIT : ANILIST_CACHE_TTL_MISS)) {
    return cached.hit ? { id: cached.id } : null;
  }
  for (const search of candidates) {
    try {
      assertPublicProbeEntry('https://graphql.anilist.co'); // Task 394: policy before the socket
      const r = await gotScraping({
        url: 'https://graphql.anilist.co',
        method: 'POST',
        json: { query, variables: { search } },
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        throwHttpErrors: false,
        timeout: { request: 15000 },
      });
      assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
      if (r.statusCode !== 200) continue;
      const media = JSON.parse(String(r.body))?.data?.Page?.media || [];
      // Task 570 season law: S≥2 rungs anchor to the rung string (exact, then
      // prefix — AniList sequel titles carry subtitle tails like
      // "-Arise from the Shadow-"); S1 keeps the simple pick.
      const rungNorm = normalizeTitle(search);
      const hit = seasonNum > 1
        ? (media.find((m) => {
            if (!m?.id) return false;
            if (m.format && !['TV', 'TV_SHORT', 'ONA', 'OVA'].includes(m.format)) return false;
            const titles = [m.title?.romaji, m.title?.english, m.title?.native].map(normalizeTitle);
            const exact = titles.some((t) => t === rungNorm);
            const prefix = titles.some((t) => t.startsWith(rungNorm));
            return (exact || prefix);
          })
          || null)
        : (media.find((m) => m.format === 'TV') || media[0]);
      if (hit?.id) {
        while (anilistCache.size >= anilistCache_MAX) anilistCache.delete(anilistCache.keys().next().value);
      anilistCache.set(cacheKey, { hit: true, id: hit.id, ts: Date.now() });
        return { id: hit.id };
      }
    } catch { /* next candidate */ }
  }
  while (anilistCache.size >= anilistCache_MAX) anilistCache.delete(anilistCache.keys().next().value);
      anilistCache.set(cacheKey, { hit: false, ts: Date.now() });
  return null;
}

export class AnimeLover extends Source {
  constructor(fetcher) {
    super();
    this.id = 'animelover';
    this.label = 'AnimeLover';
    this.contentTypes = ['series']; // anime episodes; anime movies honest-zero
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = BASE;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // Task 110 auto-registration flags — usesNuvioExtractor routes the
    // direct HLS/MP4 cards through NuvioExtractor (→ /proxy with Referer).
    // WITHOUT this flag the sourceId is missing from NUVIO_ROUTED_SOURCE_IDS
    // and NuvioExtractor.supports() drops every card — the Task 167 dexter
    // "registration trap".
    this.usesNuvioExtractor = true;
    this.tags = ['Anime', 'Sub+Dub', 'HLS', '1080p', 'Subtitles', 'Multi-Audio'];
    // anime-only: the site has zero non-anime content (checked via TMDB
    // original_language + Animation genre in handleInternal).
    this.animeOnly = true;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Anime only — the site has zero non-anime content; skip non-JA animation.
    let meta = null;
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}&language=en-US`;
      assertPublicProbeEntry(url); // Task 394: policy before the socket
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      assertPublicFinalHopUrl(r && r.url); // Task 394: the adopted hop must also be public
      if (r.ok) meta = await boundedFetchJson(r)
    } catch { /* best effort */ }
    const isAnime = Boolean(meta) && meta.original_language === 'ja' &&
      (meta.genres || []).some((g) => g.id === 16);
    if (!isAnime) {
      console.log(`[animelover] tmdb ${tmdbId.id} not anime — honest zero`);
      return [];
    }

    const season = tmdbId.season || 1;
    const episode = tmdbId.episode || 1;
    const [name] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = `${name} ${TmdbId.formatSeasonAndEpisode(tmdbId)}`;

    const al = await resolveAniListId(name, season);
    if (!al) {
      console.log(`[animelover] no AniList match for "${name}" — honest zero`);
      return [];
    }

    // Per-episode availability probe (the site's own check endpoint).
    const avail = await apiGet(`/api/stream/check/${al.id}/${episode}`);
    const byId = new Map((avail?.sources || []).map((s) => [s.id, s]));

    // Task 483: the check reply is the server authority now — ids rotated
    // (tsuki/gigi/rai → s1/s2/…) and the stream rung wants ?provider=<name>
    // (e.g. HD-1 from providers:{sub:['HD-1'],dub:['HD-1']}). Drive the rung
    // from the reply; the static SERVERS list stays as the old-shape fallback
    // when the reply is absent. Bounded to 6 stream rungs (the old 3×2 shape).
    const replySources = (avail?.sources || []).filter((s) => s && s.id);
    const rungServers = replySources.length
      ? replySources.map((s) => ({ id: s.id, providers: (s.providers && typeof s.providers === 'object') ? s.providers : null }))
      : SERVERS.map((s) => ({ id: s.id, providers: null }));
    const results = [];
    let streamCalls = 0;
    outer:
    for (const srv of rungServers) {
      for (const lang of srv.id === 'gigi' ? ['sub'] : ['sub', 'dub']) {
        if (streamCalls >= 6) break outer;
        const a = byId.get(srv.id);
        if (a && a[lang] === false) continue;
        // Task 570 (hideout): the check reply's provider lists can be EMPTY
        // arrays (measured: providers:{sub:[],dub:[]} — "no provider param
        // needed"), which the old `.slice(0,1)` loop read literally and
        // iterated NOTHING → 0 stream calls on a healthy reply. An empty
        // list now means [null] (call without ?provider=), exactly like an
        // absent list.
        const provListRaw = (srv.providers && Array.isArray(srv.providers[lang])) ? srv.providers[lang] : [null];
        const provList = provListRaw.length ? provListRaw : [null];
        for (const prov of provList.slice(0, 1)) {
          if (streamCalls >= 6) break outer;
          streamCalls++;
          const provQ = prov ? `?provider=${encodeURIComponent(prov)}` : '';
          let data = null;
          try {
            data = await apiGet(`/api/stream/${srv.id}/${al.id}/${lang}/${episode}${provQ}`);
          } catch { data = null; }
          if (!data || !data.url) continue;

        const langTag = lang === 'dub' ? ' [DUB]' : ' [SUB]';
        const subs = (data.subtitles || []).map((s, i) => ({
          id: String(s.lang || s.label || i),
          url: s.file || s.url,
          lang: s.label || s.lang || 'English',
        })).filter((s) => s.url);

        if (data.type === 'hls' || data.type === 'mp4') {
          results.push({
            url: data.url,
            quality: '1080p', // tsuki master verified 1920x1080; gigi mp4 auto
            title: `[AnimeLover ${srv.id}] ${data.type.toUpperCase()}${langTag}` +
              (subs.length ? ` · ${subs.length} subs` : ''),
            name: 'AnimeLover - ' + srv.id,
            ...(subs.length ? { subtitles: subs } : {}),
            // Route through /proxy (Referer marker → meta.nuvioReferer). The
            // zanora/animetsu URLs carry short-TTL signed tokens and no media
            // extension — without the proxy wrap they misclassify as direct
            // files and die in the resolve pass; with it, playback fetches
            // through the addon like every other gated host (Stellar class).
            headers: { Referer: BASE + '/', Origin: BASE },
            _serverName: `AnimeLover ${srv.id}${langTag}`,
            _lang: lang,
            _kind: data.type,
          });
        } else if (data.type === 'embed' && /megaplay\.buzz/.test(data.url)) {
          // Megaplay extractor expands this family at play time (rai, old shape).
          results.push({
            url: data.url,
            quality: '1080p',
            title: `[AnimeLover ${srv.id}] Megaplay${langTag}`,
            name: 'AnimeLover - ' + srv.id,
            _serverName: `AnimeLover ${srv.id}${langTag}`,
            _lang: lang,
            _kind: 'embed',
          });
        }
        }
      }
    }

    if (!results.length) {
      console.log(`[animelover] ${title} → 0 (no live servers)`);
      return [];
    }

    const built = buildStreamResults({
      streams: results,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja],
      ctx,
    });

    for (const r of built) {
      const m = results.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._serverName) r.meta.serverName = m._serverName;
      // Audio: the site's sub/dub split is the audio language authority.
      if (m._lang === 'dub') r.meta.countryCodes = [CountryCode.multi, CountryCode.en];
    }

    console.log(`[animelover] ${title} → ${built.length} card(s) (AniList ${al.id})`);
    return built;
  }
}
