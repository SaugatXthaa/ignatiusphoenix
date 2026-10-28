// Task 390 (audit-cf-run1: nuvio-bare-fetch-tier nikastream.cjs): entry+final-hop egress policy on scraper rungs
const { assertPublicProbeEntry, assertPublicProbeUrl } = require('../utils/guardedProbe.cjs');
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');
// NikaStream (nikastream.blog) All-In-One — Single-File Pure-Node.js Scraper
// =========================================================================
// Task 221 RE (2026-10-09): the old Anivexa aggregator backend (anivexa-api.
// sudeepdon119.workers.dev) is dead — every provider returned zero episodes
// for weeks (Task 217 battery), yet the SITE kept playing (user-verified on
// One Piece). The site's own js/episode.js?v=22 reveals the NEW backend:
//
//   https://nika-anikoto-api.clashwithsudeep.workers.dev
//     GET /api/search?q={title}
//        → { success, data: { animes: [{ id: "one-piece-odmau", name,
//              type: "TV", episodes: { sub: 1180, dub: 1155 }, ... }] } }
//     GET /api/resolve?anilistId={alId}&title={title}&ep={ep}
//        → { success, matched, anikotoId, malId, alId,
//            episode: { number, title, hasSub, hasDub,
//                       sources: { sub: "https://megaplay.buzz/stream/s-2/{id}/sub",
//                                  dub: "https://megaplay.buzz/stream/s-2/{id}/dub" } } }
//     GET /api/anime/{slug}/episodes
//        → { data: { episodes: [{ number, sources: { sub, dub } }] } }
//
// The site's four servers (PaHe / ASTA / Nika / TEK) ALL land on these
// megaplay.buzz embeds — the worker's job is the AniKoto catalog match
// (title + type + episode-count verification), and megaplay's player
// resolves the actual HLS at play time. Our Megaplay extractor already
// expands megaplay.buzz/stream/s-2/{id}/{sub|dub} end-to-end (hosts are
// matched generically — the s-1/s-2/s-5/ani/mal path families all funnel
// through the same getSourcesNew backend), so this scraper ships the
// worker's embed URLs and the extractor does the rest.
//
//INTERFACE (unchanged contract with src/source/NikaStream.js):
//   const streams = await nika.getStreams(tmdbId, type, season, episode);
//   → [{ url, type: "embed", server, subDub, referer }]

const NIKA_WORKER = 'https://nika-anikoto-api.clashwithsudeep.workers.dev';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// In-process worker response cache: the resolve endpoint is the hot path for
// every episode of a season watch — keyed per (anilistId|title|ep). TTL 30min
// matches the source's own ttl; embed URLs are stable catalog data, not
// short-lived signed payloads (the megaplay page itself resolves fresh HLS).
const resolveCache = new Map(); // key → { ts, value }
const RESOLVE_TTL = 30 * 60 * 1000;

async function workerGet(path, timeoutMs = 20000) {
  // got-scraping is ESM-only — dynamic import works from CJS.
  const { gotScraping } = await import('got-scraping');
  try {
    assertPublicProbeEntry(NIKA_WORKER + path);
    const r = await gotScraping({
      url: NIKA_WORKER + path,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json',
        'Referer': 'https://nikastream.blog/',
        'Origin': 'https://nikastream.blog',
      },
      throwHttpErrors: false,
      timeout: { request: timeoutMs },
    });
    assertPublicFinalHopUrl(r && r.url);
    if (r.statusCode !== 200) return null;
    try { return JSON.parse(String(r.body)); } catch { return null; }
  } catch {
    return null;
  }
}

// Worker resolve: title+anilistId+ep → { sub, dub } megaplay embed URLs.
// The endpoint does its own AniKoto catalog verification (matched:true) —
// an unmatched response is honest-null, we do NOT guess slugs.
async function resolveEpisode(title, anilistId, episode) {
  const key = `${anilistId || ''}|${title}|${episode}`;
  const cached = resolveCache.get(key);
  if (cached && Date.now() - cached.ts < RESOLVE_TTL) return cached.value;

  const params = new URLSearchParams({ title: String(title || ''), ep: String(episode || 1) });
  if (anilistId) params.set('anilistId', String(anilistId));
  const data = await workerGet('/api/resolve?' + params.toString(), 25000);
  let value = null;
  if (data && data.success && data.matched && data.episode && data.episode.sources) {
    const s = data.episode.sources;
    value = {
      anikotoId: data.anikotoId || null,
      episodeTitle: data.episode.title || null,
      hasSub: Boolean(data.episode.hasSub),
      hasDub: Boolean(data.episode.hasDub),
      sub: typeof s.sub === 'string' && s.sub.startsWith('http') ? s.sub : null,
      dub: typeof s.dub === 'string' && s.dub.startsWith('http') ? s.dub : null,
    };
  }
  resolveCache.set(key, { ts: Date.now(), value });
  if (resolveCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of resolveCache) if (now - v.ts > RESOLVE_TTL) resolveCache.delete(k);
  }
  return value;
}

// Fallback path when /api/resolve fails (no anilistId, or transient): search
// the catalog by title, pick the best TV match, pull per-episode sources.
async function searchFallback(title, episode) {
  const data = await workerGet('/api/search?q=' + encodeURIComponent(String(title || '').slice(0, 80)), 20000);
  const animes = data && data.success && data.data && Array.isArray(data.data.animes) ? data.data.animes : [];
  const clean = String(title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  // Prefer exact-name TV matches (the site's own verification signal).
  const tv = animes.filter((a) => a.type === 'TV');
  const exact = tv.find((a) => String(a.name || '').toLowerCase().replace(/[^a-z0-9]/g, '') === clean)
    || tv.find((a) => String(a.name || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(clean))
    || (clean.includes('onepiece') ? tv[0] : null);
  if (!exact || !exact.id) return null;
  const eps = await workerGet(`/api/anime/${encodeURIComponent(exact.id)}/episodes`, 25000);
  const list = eps && eps.data && Array.isArray(eps.data.episodes) ? eps.data.episodes : [];
  const ep = list.find((e) => Number(e.number) === Number(episode));
  const sources = ep && ep.sources ? ep.sources : null;
  if (!sources) return null;
  return {
    anikotoId: exact.id,
    episodeTitle: ep.title || null,
    hasSub: sources.sub != null,
    hasDub: sources.dub != null,
    sub: typeof sources.sub === 'string' && sources.sub.startsWith('http') ? sources.sub : null,
    dub: typeof sources.dub === 'string' && sources.dub.startsWith('http') ? sources.dub : null,
  };
}

async function getStreams(tmdbId, type, season, episode, hints) {
  const title = hints && hints.title ? hints.title : null;
  const anilistId = hints && hints.anilistId ? hints.anilistId : null;
  const epNum = Number(episode) || 1;

  if (!title) return [];

  let resolved = await resolveEpisode(title, anilistId, epNum);
  if (!resolved || (!resolved.sub && !resolved.dub)) {
    resolved = await searchFallback(title, epNum);
  }
  if (!resolved || (!resolved.sub && !resolved.dub)) {
    console.log(`[nikastream] no AniKoto match for "${title}" ep ${epNum}`);
    return [];
  }

  const streams = [];
  const push = (url, subDub) => {
    if (!url) return;
    try { url = assertPublicProbeUrl(url); } catch { return; } // worker-adopted embed URL must pass the name policy or the card is dropped
    streams.push({
      url,
      type: 'embed',
      server: 'AniKoto',
      subDub,
      // megaplay pages are host-matched by the Megaplay extractor; the
      // referer below is what the extractor's gotGet already sends.
      referer: 'https://megaplay.buzz/',
      title: resolved.episodeTitle || null,
    });
  };
  push(resolved.sub, 'SUB');
  push(resolved.dub, 'DUB');
  console.log(`[nikastream] "${title}" ep ${epNum} → ${streams.length} embed stream(s) (anikoto ${resolved.anikotoId})`);
  return streams;
}

module.exports = {
  getStreams: getStreams,
  resolveEpisode: resolveEpisode,
};
