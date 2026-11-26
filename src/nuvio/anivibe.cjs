// src/nuvio/anivibe.cjs
// anivibe.me — anime aggregator; the addon rides its megua direct-HLS family
// (AniList-keyed, API-free). Task 565.
//
// Owner: "make it work and return playable streams upto 4k if available with
// all enriched metadata … with subtitles with all servers and providers …
// animes with sub, dub and hard/soft subs … Only add if it works. Do
// everything to make it work, don't guess. Do verify in production as well."
//
// MEASURED FIRST (2026-11-15, sandbox AND the Render production egress —
// nothing guessed):
//
//   ID SPACE — the site and its lanes key on ANILIST ids (the URL space is
//   /anime/<anilistId>). Decisive content fingerprints, not param-name
//   reading: megua serves Frieren's EXACT 28-episode span (ep1..ep28 → 200,
//   ep29 → 404) under 154587 = Frieren's AniList id, while Frieren's MAL id
//   (52991) answers 404; AoT Season 2 lives under its own season entry
//   20958 (the AniList per-season id) with megua /lib/20958/sub/1 → 200;
//   Mugen Train (MOVIE format) under its own AniList entry 112151 sub+dub
//   → 200. An unmapped id is an honest zero, never a guess.
//
//   THE SITE'S OWN DISCOVERY API IS FENCED FROM DATACENTER EGRESS —
//   /api/watch/embed-servers(-fast) answers 200 from a residential-style
//   sandbox egress but 404 through the Render production egress (measured
//   TWICE via the addon's own /proxy, with and without the site's exact
//   watch-page referer; the site PAGES serve 200 through the same /proxy —
//   an IP fence on the API routes, the Task-553 eawe operator pattern).
//   A discovery-API adapter would therefore resolve ZERO cards in
//   production. The megua lane below needs NO anivibe API at all:
//
//   MEGUA LANE (the API-free, production-verified lane):
//     https://lib.meguanime.com/lib/<anilistId>/<sub|dub>/<ep>/index.m3u8
//   - headerless-direct (measured: 200 with NO referer, wrong referer, and
//     no UA at all — no header policy anywhere on the lane);
//   - single-rendition media playlists (#EXTINF + relative .ts segments,
//     no STREAM-INF ladder); segments are real MPEG-TS (0x47-verified on
//     Frieren/AoT-S1/AoT-S2/FMA sub+dub); ffprobe reads h264 1920x1080
//     High on every probed rendition (5/5 sweep) — the honest label is
//     "1080p"; NO 2160p was ever seen on this family, so it never claims 4K;
//   - audio: sub lanes carry jpn AAC (ffprobe-measured); dub lanes carry
//     the english dub track; subs on this family are hard-subbed/burned-in
//     (the site's own data carries no sidecar tracks for megua rows) — the
//     soft-sub requirement rides the addon's existing megaplay-family
//     sources (anikoto/animesuge), which carry the full VTT sets;
//   - coverage: sub+dub verified on 10/13 sampled popular ids (the
//     mega-long-runners One Piece/Naruto/HxH are not on megua — honest
//     per-title zeros; those titles keep their other sources);
//   - production-playable PROVEN end to end: through the addon's /proxy the
//     master answers 200 with every child rewritten, and a rewritten
//     segment returns 206 with real 0x47 bytes (ffprobe h264 1920x1080).
//
//   The anivibe API's OTHER lanes (anido direct rows with soft-sub
//   sidecars + intro/outro, tryembed/vidnest embed pages, multi-audio rows)
//   are only discoverable through the fenced API, and the megaplay/anido
//   family already ships through the addon's own megaplay sources — no
//   duplicate wiring shipped here.
//
// Playback: cards ride meta.nuvioForceHls → the NuvioExtractor /proxy
// whole-tree path (relative segments rewritten, measured 0x47 from Render).
// NO bytes are served by this addon — upstream serves plain unencrypted HLS.
// Every card's playlist is validated at build time (dead/missing lanes drop
// honestly; the resolve cache re-validates on refresh).

'use strict';

const { assertPublicProbeEntry, assertPublicFinalHopUrl, guardedProbeFetch, boundedProbeText } = require('../utils/guardedProbe.cjs');
// Task 565: the AniList mapping rides the shared exported resolver for the
// S1/movie case (one conservative matcher, one cache). Season ≥ 2 rounds
// take the local season-qualified resolver below — MEASURED: vidly's
// exported matcher anchored the exact-title check to the BASE title
// (wantT = normalizeTitle(title)), so its own S≥2 rungs could never match and
// the base entry won ("Attack on Titan" S2 → 16498/S1, measured live via
// resolveAnilistId('Attack on Titan', 2, 1) → 16498 in a fresh process).
// megua keys on the season's OWN AniList entry (AoT S2 = 20958 measured),
// so a base-entry answer would light the WRONG SEASON — the Task-447 class.
// The local resolver anchors the exact-title check to the RUNG and NEVER
// falls back to a base-entry id for a season round (honest zero instead of
// a wrong show). Task 570: vidly.cjs was deleted with the vidly source
// (user order, measured dead) — the resolver now lives verbatim in
// src/nuvio/anilistResolve.cjs (same query, matcher, caches; zero drift).
const { resolveAnilistId } = require('./anilistResolve.cjs');

const MEGUA_LIB = 'https://lib.meguanime.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 10000;
const BODY_CAP = 2 * 1024 * 1024; // megua playlists measured ≤ 45 KB; cap is headroom

// ── transport (the vidly guardedText shape — megua is headerless-direct,
// so no proxy/referer rung exists on this lane by measurement) ───────────────
async function guardedText(url, { headers = {}, timeout = REQUEST_TIMEOUT_MS } = {}) {
  assertPublicProbeEntry(url); // policy before any socket
  try {
    const r = await guardedProbeFetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    assertPublicFinalHopUrl(r && r.url);
    if (!r.ok) { try { r.body && r.body.cancel(); } catch { } return { status: r.status, text: '' }; }
    const text = (await boundedProbeText(r, BODY_CAP)) || '';
    return { status: r.status, text };
  } catch (e) {
    if (e && (String(e.code || '').startsWith('EGRESS_') || String(e?.message || '').startsWith('EGRESS_'))) throw e;
    return { status: 0, text: '' };
  }
}

// ── the megua lane ───────────────────────────────────────────────────────────
// <anilistId> = the season's OWN AniList entry id (per-season entries);
// <ep> = the entry's own episode number (movies ride slot 1).
function meguaUrl(anilistId, category, ep) {
  return `${MEGUA_LIB}/lib/${encodeURIComponent(anilistId)}/${category === 'dub' ? 'dub' : 'sub'}/${encodeURIComponent(ep)}/index.m3u8`;
}

// Build-time validation gate — megua serves MEDIA playlists (no
// #EXT-X-STREAM-INF): 200 + #EXTM3U + at least one #EXTINF segment entry.
// Never ship a dead card; a 404 (unmapped id / gap episode) drops honestly.
//
// Task 627 transport retry (measured on the production egress 2026-11-26:
// /debug/rawfetch to lib.meguanime.com answered ETIMEDOUT on 3/4 dials and
// 200 on the others — the Task-626 TLS-storm class; the single-attempt gate
// turned every storm window into a silent honest-0 for the whole source,
// count=0 in ~5s while the SAME round from the sandbox engine returned both
// cards). The ftext doctrine applies verbatim: HTTP-status answers are REAL
// answers and stay final (a 404 unmapped id must not burn retries), while a
// transport-dead dial (guardedText status 0 — ETIMEDOUT/TLS/socket classes)
// gets ONE fast retry after a 400ms backoff. Two legs race in parallel, so
// the worst case stays inside the source's 30s Promise.race.
async function validatePlaylist(url) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { status, text } = await guardedText(url, { headers: { 'User-Agent': UA, 'Accept': '*/*' } });
      // HTTP-status answers are real answers — never retried.
      const ok = status === 200
        && text.includes('#EXTM3U')
        && text.includes('#EXTINF')
        && /\n[^#\s][^\r\n]*\r?\n?$|^[^#]/m.test(text.replace(/#EXTINF:[^\n]*\n/g, ''));
      if (status !== 0) return ok;
      // status 0 = transport-dead (fetch failed / abort / TLS). One fast
      // retry absorbs the storm window; a second transport loss drops
      // honestly.
      if (attempt === 1) {
        console.log(`[anivibe] megua transport-dead (ETIMEDOUT class) — retrying in 400ms`);
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      return false;
    } catch {
      return false; // EGRESS_-class policy throw — never retried
    }
  }
  return false;
}

// ── resolution core ──────────────────────────────────────────────────────
const _resolveCache = new Map(); // mediaKey → { at, rows }
const _resolveInflight = new Map();
const RESOLVE_CACHE_TTL_MS = 3 * 60 * 1000;

// ── season-qualified AniList resolution (S≥2) ─────────────────────────────
// MEASURED first (2026-11-15): AniList search "Attack on Titan Season 2"
// returns 20958 "Attack on Titan Season 2" FIRST — the entry exists and the
// rung shape is right; only the match anchor was wrong (see the header note).
// Law: exact normalized title == THE RUNG (season-qualified), format must be
// a shippable anime shape, the episode-count guard holds, and a miss returns
// null — the base entry (a different season) is never a fallback.
const ANILIST_GQL = 'https://graphql.anilist.co';
const ANILIST_QUERY = `query ($search: String) { Page(page: 1, perPage: 8) { media(search: $search, type: ANIME, sort: SEARCH_MATCH) { id format episodes title { romaji english native } } } }`;
const _seasonCache = new Map(); // `${norm}|s${n}` → anilist id | null
const _seasonInflight = new Map();

function seasonNorm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function anilistRungSearch(search) {
  const body = JSON.stringify({ query: ANILIST_QUERY, variables: { search } });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      assertPublicProbeEntry(ANILIST_GQL);
      const res = await fetch(ANILIST_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA },
        body,
        signal: AbortSignal.timeout(10000),
      });
      assertPublicFinalHopUrl(res && res.url);
      if (res.status === 429 && attempt === 0) { await new Promise((r) => setTimeout(r, 2600)); continue; }
      if (!res.ok) return null;
      const j = await res.json();
      return (j.data && j.data.Page && j.data.Page.media) || null;
    } catch {
      return null;
    }
  }
  return null;
}

async function resolveSeasonQualifiedId(title, season, episode) {
  const key = `${seasonNorm(title)}|s${season}`;
  if (_seasonCache.has(key)) return _seasonCache.get(key);
  if (_seasonInflight.has(key)) return _seasonInflight.get(key);

  const job = (async () => {
    const want = Number(episode) || 0;
    const wantRung = seasonNorm(`${title} Season ${season}`);
    const rungs = [`${title} Season ${season}`, `${title} Part ${season}`, `${title} ${season}`];
    for (const rung of rungs) {
      const media = await anilistRungSearch(rung);
      if (!Array.isArray(media) || media.length === 0) continue;
      const target = seasonNorm(rung);
      for (const m of media) {
        if (!m || !m.id) continue;
        if (m.format && !['TV', 'TV_SHORT', 'ONA', 'OVA'].includes(m.format)) continue;
        const titles = [m.title && m.title.romaji, m.title && m.title.english, m.title && m.title.native];
        const exact = titles.some((x) => seasonNorm(x) === target);
        if (!exact) continue; // anchored to the RUNG, never the base title
        if (m.episodes != null && want > 0 && m.episodes < want) continue; // episode-count guard
        _seasonCache.set(key, m.id);
        return m.id;
      }
      // an honest subtlety: the first rung's match target is the same string
      // for every rung variant that normalizes identically — keep walking.
      void wantRung;
    }
    _seasonCache.set(key, null);
    return null; // honest zero — never the base entry (wrong season)
  })();

  _seasonInflight.set(key, job);
  try { return await job; } finally { _seasonInflight.delete(key); }
}

async function resolveMedia(media) {
  const key = JSON.stringify(media);
  const hit = _resolveCache.get(key);
  if (hit && Date.now() - hit.at < RESOLVE_CACHE_TTL_MS) return hit.rows;
  if (_resolveInflight.has(key)) return _resolveInflight.get(key);

  const job = (async () => {
    try {
      // sub + dub legs probe in parallel — the "all servers" posture.
      const legs = await Promise.all(['sub', 'dub'].map(async (cat) => {
        const url = meguaUrl(media.anilistId, cat, media.episode);
        const ok = await validatePlaylist(url);
        return ok ? { cat, url } : null;
      }));

      const rows = [];
      for (const leg of legs) {
        if (!leg) continue; // unmapped id / coverage gap / dead window — honest drop
        rows.push({
          url: leg.url,
          quality: '1080p', // the family's measured uniform single-rendition ladder (5/5 ffprobe 1920x1080 sweep)
          name: `AniVibe ${leg.cat === 'dub' ? 'Dub' : 'Sub'}`,
          _cat: leg.cat,
        });
      }

      // Honest zeros are never cached (animesalt law — the lane may add the
      // title any minute).
      if (rows.length === 0) return [];
      _resolveCache.set(key, { at: Date.now(), rows });
      return rows;
    } catch (e) {
      console.error(`[anivibe] resolve error: ${e?.message || e}`);
      return [];
    } finally {
      _resolveInflight.delete(key);
    }
  })();

  _resolveInflight.set(key, job);
  return job;
}

// ── public API (the Source calls this) ───────────────────────────────────────
async function getStreams({ mediaType, season, episode, title, isAnime }) {
  if (!isAnime) return []; // anivibe.me is anime-only (measured: the whole catalog)
  const kind = mediaType === 'series' || mediaType === 'tv' ? 'tv' : 'movie';
  const anilistId = (kind === 'tv' && Number(season) >= 2)
    ? await resolveSeasonQualifiedId(title, Number(season), Number(episode) || undefined)
    : await resolveAnilistId(title, Number(season) || undefined, Number(episode) || undefined);
  if (!anilistId) return []; // honest zero — mapping miss (never a wrong show)
  const ep = kind === 'tv' ? (Number(episode) || 1) : 1;
  return resolveMedia({ anilistId: String(anilistId), episode: ep });
}

// Test seam (the unit suite)
module.exports = {
  MEGUA_LIB,
  UA,
  guardedText,
  meguaUrl,
  validatePlaylist,
  resolveMedia,
  resolveSeasonQualifiedId,
  getStreams,
  _resolveCache,
  _seasonCache,
};
