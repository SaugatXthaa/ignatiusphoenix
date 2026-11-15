// src/nuvio/anilistResolve.cjs
// Shared TMDB-name → AniList-id resolver (Task 570 extraction).
//
// LIVED in src/nuvio/vidly.cjs until Task 570 removed the vidly/vidy/cineby/
// hdfilme sources (user order, all four measured dead — Render-egress
// reputation / site pivots). AniVibe (src/nuvio/anivibe.cjs) rides the
// resolver, so the AniList mapping was extracted VERBATIM into this shared
// module before vidly.cjs was deleted — same query, same matcher, same
// caches, zero behavior drift. AniList ids are stable; the cache is
// process-local and capped by the callers' usage (title+season keys only).
//
// Policy (Task 394 class, preserved): entry name+DNS policy before the
// socket, final-hop check on the adopted response — the same
// assertPublicProbeEntry/assertPublicFinalHopUrl guards the vidly module ran.

const { assertPublicProbeEntry, assertPublicFinalHopUrl } = require('../utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANILIST_GQL = 'https://graphql.anilist.co';
const ANILIST_QUERY = `query ($search: String) { Page(page: 1, perPage: 8) { media(search: $search, type: ANIME, sort: SEARCH_MATCH) { id format episodes startDate { year } title { romaji english native } } } }`;

const _anilistCache = new Map(); // `${titleLower}|s${season}` → anilist id | null
const _anilistInflight = new Map();

function normalizeTitle(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function anilistSearch(search) {
  const body = JSON.stringify({ query: ANILIST_QUERY, variables: { search } });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      assertPublicProbeEntry(ANILIST_GQL); // NikaStream GQL-rung policy
      const res = await fetch(ANILIST_GQL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'User-Agent': UA },
        body,
        signal: AbortSignal.timeout(10000),
      });
      assertPublicFinalHopUrl(res && res.url); // the adopted hop must be public
      if (res.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 2600));
        continue;
      }
      if (!res.ok) return null;
      const j = await res.json();
      return (j.data && j.data.Page && j.data.Page.media) || null;
    } catch {
      return null;
    }
  }
  return null;
}

// Conservative matcher: exact normalized title on any of romaji/english/native
// AND (episodes unknown OR episodes >= requested episode). For S≥2 the S1
// entry (whose episode count the requested absolute episode usually busts) is
// structurally rejected by the episode guard; a season-qualified search rung
// runs first so sequels with their own entries win (the Task-447 class).
async function resolveAnilistId(title, season, episode) {
  const key = `${normalizeTitle(title)}|s${season || 1}`;
  if (_anilistCache.has(key)) return _anilistCache.get(key);
  if (_anilistInflight.has(key)) return _anilistInflight.get(key);

  const job = (async () => {
    const want = Number(episode) || 0;
    const rungs = [];
    if (season && season >= 2) rungs.push(`${title} Season ${season}`, `${title} Part ${season}`, `${title} ${season}`);
    rungs.push(title);
    for (const rung of rungs) {
      const media = await anilistSearch(rung);
      if (!Array.isArray(media) || media.length === 0) continue;
      const wantT = normalizeTitle(title);
      for (const m of media) {
        if (!m || !m.id) continue;
        if (m.format && !['TV', 'TV_SHORT', 'ONA', 'OVA', 'MOVIE'].includes(m.format)) continue;
        const titles = [m.title && m.title.romaji, m.title && m.title.english, m.title && m.title.native];
        const exact = titles.some((x) => normalizeTitle(x) === wantT);
        if (!exact) continue;
        if (m.episodes != null && want > 0 && m.episodes < want) continue; // episode-count guard
        _anilistCache.set(key, m.id);
        return m.id;
      }
    }
    _anilistCache.set(key, null);
    return null;
  })();

  _anilistInflight.set(key, job);
  try { return await job; } finally { _anilistInflight.delete(key); }
}

// Test seam (task565 unit suite + task448-style unit parity with the old
// vidly.cjs export shape).
module.exports = {
  resolveAnilistId,
  anilistSearch,
  normalizeTitle,
  _anilistCache,
  _anilistInflight,
};
