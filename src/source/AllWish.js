// src/source/AllWish.js
// allwish → anirex.to (Task 570; owner: "Allwish.me to https://anirex.to/home
// (check its working)"). MEASURED 2026-11-15, nothing guessed:
//
// ── What the old lane was ────────────────────────────────────────────────────
// all-wish.me (Animesuge clone, Laravel /ajax) is GONE — the domain 301s to
// anirex.to which is a DIFFERENT platform (Task 569 verdict: /filter 404,
// /ajax gone, anilist-keyed slugs — a port, not a domain swap).
//
// ── What anirex.to is (measured) ────────────────────────────────────────────
// A SvelteKit anime catalog keyed by AniList id (slug = "{title}-{anilistId}"),
// server-side friendly APIs (all 200 from the sandbox egress):
//   GET /api/search?q={name}
//     → {success, data:[{id, anilist_id, slug, title_romaji, title_english,
//        title_native, format:"TV|MOVIE|…", episodes_count, sub_count,
//        dub_count, …}]}
//   GET /api/anime/{slug}/episodes?per_page=2500
//     → {success, data:[{id, anime_id, episode_number, has_sub, has_dub,
//        has_chinese, …}]}
//   GET /api/v1/watch/{anilistId}/{ep}
//     → {anime_id, episode, audio:"dual", duration_seconds,
//        servers:[{id, player_url:"https://flixcloud.cc/e/{token}?v=2", audio}]}
// The player hop is a flixcloud.cc embed — Cloudflare-manage-challenged for
// DATACENTER transports (the Task-264 ReAnime terminal class — headless AND
// got-scraping both land on "Just a moment"), but the WATCH API itself is
// open, so the lane ships the flixcloud embed as an externalUrl-class card
// (the VixSrc/VidLink precedent): the client's WebView/real-browser context
// is exactly the traffic class that plays it (the site works in browsers —
// the owner confirmed the move). audio:"dual" means the embed carries both
// sub and dub tracks in one player.
//
// Flow:
//   1. TMDB id + name/year (+ the anime gate — the catalog is anime-only)
//   2. /api/search?q={name} → exact-normalized title match (season-qualified
//      rungs first; AniList models sequels as separate entries)
//   3. /api/anime/{slug}/episodes → the requested episode exists + has_sub/has_dub
//   4. /api/v1/watch/{anilistId}/{ep} → one embed card per server (dual audio)

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { boundedFetchJson } from '../utils/bounded-read.cjs'; // Task 355 class: bounded upstream body reads
// Task 390/394 class: entry+final-hop egress policy on every scraper rung
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const BASE_URL = 'https://anirex.to';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15000;

// Normalize for fuzzy title matching (the Task-221 all-wish matcher shape).
const normalize = (s) => (s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

// Bounded, policy-guarded GET (JSON APIs only — the watch flow is pure JSON).
async function apiJson(path, referer) {
  try {
    assertPublicProbeEntry(BASE_URL + path); // refusal → null → honest skip
    const r = await fetch(BASE_URL + path, {
      headers: {
        'User-Agent': UA,
        Accept: 'application/json,text/plain,*/*',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    assertPublicFinalHopUrl(r && r.url);
    if (!r.ok) return null;
    return await boundedFetchJson(r);
  } catch (e) {
    if (e && String(e.code || e.message || '').startsWith('EGRESS_')) throw e; // refusal is FINAL
    return null;
  }
}

export class AllWish extends Source {
  constructor(fetcher) {
    super();
    this.id = 'allwish';
    this.label = 'Anirex';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = BASE_URL;
    this.fetcher = fetcher;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : '');

    // Anime gate — anirex indexes anime only (AniList catalog). Without it a
    // live-action title can false-match a name lookalike (the catalog also
    // carries live-action-adjacent entries like compilation movies).
    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let isAnime = false;
    try {
      const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId.id}?api_key=${TMDB_PRIMARY}&language=en-US`;
      assertPublicProbeEntry(url);
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      assertPublicFinalHopUrl(r && r.url);
      if (r.ok) {
        const meta = await boundedFetchJson(r);
        isAnime = Boolean(meta) && (meta.original_language === 'ja' ||
          (meta.genres || []).some((g) => g.id === 16));
      }
    } catch { /* best effort — a failed TMDB gate zeroes honestly below */ }
    if (!isAnime) {
      console.log(`[allwish] tmdb ${tmdbId.id} not anime — honest zero`);
      return [];
    }

    // Step 1: search (season-qualified rungs first — AniList sequels are
    // separate entries, e.g. Solo Leveling S2 = anilist 176496; then a
    // token-truncation ladder on the base name). MEASURED 2026-11-15: anirex's
    // search engine rejects punctuated multi-token phrases — q="Frieren:
    // Beyond Journey's End" → 0 rows while q="Frieren" → 6 rows — and season
    // rungs only answer in the site's own vocabulary ("Solo Leveling Season
    // 2" → the S2 row). The ladder only widens the net; the matcher below
    // still guards identity exactly.
    const season = tmdbId.season || 0;
    const queries = [];
    if (season > 1) queries.push(`${name} Season ${season}`, `${name} Season ${String(season).padStart(2, '0')}`);
    queries.push(name);
    const tokens = String(name || '').replace(/[^\w\s]/g, ' ').split(/\s+/).filter(Boolean);
    for (let n = tokens.length - 1; n >= 1; n--) queries.push(tokens.slice(0, n).join(' '));

    const nameNorm = normalize(name);
    // Season-aware matcher (Task-447 wrong-season class — the same law the
    // AnimeLover port carries). S≥2 anchors to the RUNG in either measured
    // catalog shape — "…Season N" (Frieren S2 title_english) or "…Nnd Season"
    // (Jujutsu Kaisen S2 title_english "2nd Season") — as exact equality or a
    // digit-guarded prefix ("Solo Leveling Season 2 -Arise from the Shadow-"
    // prefixes "…Season 2"; a "-Season 20" must not). Rows whose slug carries
    // the season marker but whose titles omit it are accepted only with a
    // base-name identity prefix on a title. The base entry NEVER wins an S≥2
    // round (honest zero instead of a wrong season). S1 keeps exact equality.
    const ordinal = `${season}${season === 1 ? 'st' : season === 2 ? 'nd' : season === 3 ? 'rd' : 'th'}`;
    const rungs = season > 1
      ? [normalize(`${name} season ${season}`), normalize(`${name} ${ordinal} season`)]
      : [];
    // Measured slug shapes: "…-season-2-…" (Solo Leveling S2, AoT S2) and
    // "…-2nd-season-…" (Frieren S2, JJK S2). Both boundary-guarded so season
    // 2 never matches a "-season-21-" or "-12nd-season-" slug.
    const slugSeason2 = new RegExp(`-season-${season}(?:-|$)`);
    const slugOrdinal2 = new RegExp(`-${season}(?:nd|rd|th)-season(?:-|$)`);
    let hit = null;
    for (const q of queries) {
      const data = await apiJson(`/api/search?q=${encodeURIComponent(q)}`, `${BASE_URL}/home`);
      const rows = Array.isArray(data?.data) ? data.data : [];
      // exact normalized match on any title field; format must agree with the
      // request (TV vs MOVIE) — MOVIE format also matches a series episode of
      // a single-episode special, so keep it permissive on the series side.
      const wantFormat = mediaType === 'movie' ? 'MOVIE' : null;
      for (const row of rows) {
        if (!row?.anilist_id || !row?.slug) continue;
        if (wantFormat && String(row.format || '').toUpperCase() !== wantFormat) continue;
        const titles = [row.title_english, row.title_romaji, row.title_native].map((t) => normalize(t));
        if (season > 1) {
          const onRung = titles.some((t) => rungs.some((rg) =>
            t === rg || (t.startsWith(rg) && !/^\d/.test(t.slice(rg.length)))));
          const onSlug = (slugSeason2.test(String(row.slug)) || slugOrdinal2.test(String(row.slug)))
            && titles.some((t) => t.startsWith(nameNorm));
          if (!onRung && !onSlug) continue;
        } else if (!titles.some((t) => t === nameNorm)) continue;
        hit = row; break;
      }
      if (hit) break;
    }
    if (!hit) {
      console.log(`[allwish] no anirex match for "${name}" — honest zero`);
      return [];
    }

    // Step 2: episode existence + language flags
    const epTarget = tmdbId.season ? (tmdbId.episode || 1) : 1;
    const eps = await apiJson(`/api/anime/${hit.slug}/episodes?per_page=2500`, `${BASE_URL}/anime/${hit.slug}`);
    const epRows = Array.isArray(eps?.data) ? eps.data : [];
    const epRow = epRows.find((e) => Number(e?.episode_number) === epTarget);
    if (!epRow) {
      console.log(`[allwish] ${title} ep ${epTarget} not on anirex (${epRows.length} eps) — honest zero`);
      return [];
    }
    if (epRow.has_sub === false && epRow.has_dub === false && epRow.has_chinese === false) {
      console.log(`[allwish] ${title} ep ${epTarget} has no playable audio flags — honest zero`);
      return [];
    }

    // Step 3: watch API → flixcloud embed cards (audio:"dual" = sub+dub in one)
    const watch = await apiJson(`/api/v1/watch/${hit.anilist_id}/${epTarget}`, `${BASE_URL}/watch/${hit.slug}/${epTarget}`);
    const servers = Array.isArray(watch?.servers) ? watch.servers : [];
    if (!servers.length) {
      console.log(`[allwish] ${title} ep ${epTarget} — watch API returned no servers (honest zero)`);
      return [];
    }

    const results = [];
    const seen = new Set();
    for (const srv of servers.slice(0, 3)) {
      const playerUrl = String(srv?.player_url || '');
      if (!/^https:\/\//.test(playerUrl) || seen.has(playerUrl)) continue;
      seen.add(playerUrl);
      const audio = String(srv?.audio || watch?.audio || 'dual').toLowerCase();
      const audioLabel = audio.includes('dub') && !audio.includes('dual') ? 'Dub' : audio.includes('sub') && !audio.includes('dual') ? 'Sub' : 'Sub+Dub';
      const host = (() => { try { return new URL(playerUrl).host; } catch { return 'embed'; } })();
      results.push({
        url: new URL(playerUrl),
        meta: {
          countryCodes: audioLabel === 'Dub' ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
          title: `${title} (Anirex · ${audioLabel} · ${host})`,
          sourceId: this.id,
          sourceLabel: this.label,
        },
      });
    }

    console.log(`[allwish] ${title} → ${results.length} card(s) (anirex anilist ${hit.anilist_id}, ep ${epTarget})`);
    return results;
  }
}
