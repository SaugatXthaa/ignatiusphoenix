// src/nuvio/filmu.cjs — Task 258 revival backend for the speedracelight family
// (cineby, cinebyrocks, videasy, videasyto).
//
// WHY: api.speedracelight.com is dead at the edge — 502 with every transport
// (curl plain/h2/tls12, got-scraping default + chrome fingerprint) from both
// sandbox and prod egresses (measured 2026-10-13). The consumer sites moved
// on: cineby.by's player now embeds vidfast.vc (Next.js encrypted-props
// player, CF-blocks headless browsers but 200s curl), vidbolt.xyz embeds
// filmu.in. filmu's own bundles (embed.filmu.in/assets/servers-*.js) ship an
// UNOBFUSCATED multi-provider API map — reverse-engineered from there, every
// step verified live:
//
//   1. Singularity (movie + tv):
//        GET https://embed.filmu.in/api/singularity-movie?id={tmdbId}
//        GET https://embed.filmu.in/api/singularity-tv?tmdb={tmdbId}&s={s}&e={e}
//            headers: Chrome UA + Referer/Origin https://embed.filmu.in/
//            (the TV route 403s "Direct access forbidden" without Referer)
//        → { source, m3u8_path, sources: [{url, quality, type}], _base }
//        Streams are absolute HLS masters on img.rousav.tech /
//        img.animecurx.tech — verified playable DIRECT (Inception master
//        200 #EXTM3U dual-audio Hindi/English; GoT S1E1 1080p).
//
//   2. Videasy scrape (filmu's own videasy aggregator pool):
//        GET https://showbox.filmu.in/scrape/Videasy/{movie|tv}/{imdbId|tmdb{tmdbId}}
//            ?tmdbId=&title=&year=[&season=&episode=]
//            headers: x-api-key c2bee5b7... (filmu embed bundle constant)
//        → { name: "Videasy", sources: [{name: "VidEasy • Phoenix", url,
//            quality, type, headers: {Origin/Referer vidy.st, UA Chrome/124}}] }
//        The provider headers are REQUIRED for playback (bare curl 403s
//        openresty; with the shipped vidy.st Origin/Referer the paleoak
//        master returns #EXTM3U). Cards ship requestHeaders and the resolver
//        wraps HLS+Referer cards through /proxy (Task 143 pattern).
//        NOTE: api.filmu.in (the other pool) 200s but its videasy backend
//        407s on the speedracelight seed — showbox is the healthy pool.
//        Allmovieland (X() /api/proxy?b64path) was also measured but its
//        /proxy/m3u8 finals serve an HTML sandbox-blocker to non-browser
//        clients — not usable server-side, skipped.
//
// Transports: got-scraping primary, fetchWithCurl fallback (cf-fetch escape
// hatch). Every failure is honest (null / []) — no fabricated cards.

const { fetchWithCurlGuarded } = require('../utils/cf-fetch.cjs');
// run-6 fix (confirmed low: sibling-rung asymmetry): the got rung re-runs
// the final-hop policy on its effective URL.
const { assertPublicFinalHopUrl } = require('../utils/egress-guard.cjs');

const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EMBED_BASE = 'https://embed.filmu.in';
const SHOWBOX_BASE = 'https://showbox.filmu.in';
const SHOWBOX_KEY = 'c2bee5b74986ab27aa92f3056f1b1732775e7b12022cab6b5267ad26bc9f65f1';
const REQUEST_TIMEOUT_MS = 15000;

async function fetchJson(url, { headers = {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  // got-scraping primary (browser TLS fingerprint)
  try {
    const { gotScraping } = await import('got-scraping');
    const r = await gotScraping(url, {
      headers: { 'user-agent': CHROME_UA, accept: 'application/json, text/plain, */*', ...headers },
      timeout: { request: timeoutMs },
      throwHttpErrors: false,
      followRedirect: true,
      // Task 265 (CF/security audit): rejectUnauthorized:false REMOVED —
      // openssl s_client MEASURED filmu.in serving a valid Let's Encrypt
      // chain (Verify return code: 0). Disabling cert validation made the
      // API responses MITM-able for zero benefit.
    });
    assertPublicFinalHopUrl(r && r.url); // run-6 fix: post-redirect effective URL
    if (r.statusCode >= 200 && r.statusCode < 300 && r.body) {
      return JSON.parse(typeof r.body === 'string' ? r.body : r.body.toString('utf8'));
    }
    console.log(`[filmu] HTTP ${r.statusCode} from ${new URL(url).host}${new URL(url).pathname}`);
  } catch (e) {
    console.log(`[filmu] got-scraping error on ${new URL(url).host}: ${e?.message || e}`);
  }
  // curl fallback (different TLS fingerprint — cf-fetch escape hatch).
  // Task 291: guarded path — entry + effective-URL final-hop egress policy.
  try {
    const r = await fetchWithCurlGuarded(url, { headers: { Accept: 'application/json', ...headers }, maxTimeSec: Math.ceil(timeoutMs / 1000) + 5 });
    const text = r.text.trim();
    if (text.startsWith('{') || text.startsWith('[')) return JSON.parse(text);
  } catch (e) {
    console.log(`[filmu] curl fallback error: ${e?.message || e}`);
  }
  return null;
}

function qualityRank(q) {
  const s = String(q || '').toLowerCase();
  if (s.includes('2160') || s === '4k' || s.includes('4k')) return 4;
  if (s.includes('1440')) return 3;
  if (s.includes('1080')) return 2;
  if (s.includes('720')) return 1;
  return 0;
}

// ---------------------------------------------------------------------------
// Singularity backend (cineby, cinebyrocks)
// ---------------------------------------------------------------------------

async function getStreams(tmdbId, mediaType, season, episode, preloaded) {
  try {
    const url = mediaType === 'tv'
      ? `${EMBED_BASE}/api/singularity-tv?tmdb=${encodeURIComponent(String(tmdbId))}&s=${encodeURIComponent(String(season || 1))}&e=${encodeURIComponent(String(episode || 1))}`
      : `${EMBED_BASE}/api/singularity-movie?id=${encodeURIComponent(String(tmdbId))}`;
    const data = await fetchJson(url, {
      headers: { Referer: `${EMBED_BASE}/`, Origin: EMBED_BASE },
    });
    if (!data || typeof data !== 'object') return [];

    // The API's own shape: sources[] of {url, quality, type}; a bare
    // m3u8_path + _base fallback when sources is empty (bundle's logic).
    let sources = Array.isArray(data.sources) ? data.sources : [];
    if (!sources.length && data.m3u8_path && data._base) {
      sources = [{ url: `${String(data._base).replace(/\/$/, '')}/${String(data.m3u8_path).replace('downloads/', '')}`, quality: '1080p', type: 'm3u8' }];
    }

    const streams = [];
    const seen = new Set();
    for (const s of sources) {
      if (!s || !s.url) continue;
      let u = String(s.url);
      if (!u.startsWith('http')) {
        if (!data._base) continue;
        u = `${String(data._base).replace(/\/$/, '')}/${String(u).replace('downloads/', '')}`;
      }
      if (!/^https:\/\//.test(u) || seen.has(u)) continue;
      seen.add(u);
      const q = String(s.quality || '1080p').trim() || '1080p';
      const brand = String(preloaded?.brand || 'Cineby').trim() || 'Cineby';
      streams.push({
        url: u,
        quality: q,
        title: `${q} · Singularity`,
        name: brand,
        headers: { Referer: `${EMBED_BASE}/`, 'User-Agent': CHROME_UA },
        subtitles: Array.isArray(s.subtitles) ? s.subtitles : [],
      });
    }
    // Highest quality first
    streams.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
    return streams;
  } catch (e) {
    console.error('[filmu] singularity error:', e?.message || e);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Videasy scrape backend (videasy, videasyto)
// ---------------------------------------------------------------------------

async function getVideasyStreams(tmdbId, mediaType, season, episode, preloaded) {
  try {
    const imdb = String(preloaded?.imdbId || '').trim();
    const slug = imdb || `tmdb${tmdbId}`;
    const qs = new URLSearchParams();
    qs.set('tmdbId', String(tmdbId));
    if (preloaded?.title) qs.set('title', preloaded.title);
    if (preloaded?.year) qs.set('year', String(preloaded.year));
    if (mediaType === 'tv') {
      qs.set('season', String(season || 1));
      qs.set('episode', String(episode || 1));
    }
    const url = `${SHOWBOX_BASE}/scrape/Videasy/${mediaType === 'tv' ? 'tv' : 'movie'}/${encodeURIComponent(slug)}?${qs}`;
    const data = await fetchJson(url, {
      headers: { 'x-api-key': SHOWBOX_KEY, Referer: `${EMBED_BASE}/` },
      timeoutMs: 25000, // the pool resolves providers server-side — slower
    });
    if (!data || !Array.isArray(data.sources)) return [];
    // Task 622 (observability rider): a 200-with-empty-sources used to flow
    // through this loop and return [] with ZERO log lines — the silent-zero
    // class measured on prod 2026-11-25 (the videasy platform went dark:
    // videasy.to DNS SERVFAILs platform-wide, the filmu seed answers 403).
    // The pool ships the reason in data._debug.trace — surface it so the
    // next dark window is diagnosable from telemetry alone.
    if (!data.sources.length) {
      const trace = data?._debug?.trace;
      console.log(`[filmu] videasy sources empty for ${slug} ${mediaType}${mediaType === 'tv' ? ` S${season || 1}E${episode || 1}` : ''}${Array.isArray(trace) && trace.length ? ` — trace: ${trace.join(' | ').slice(0, 300)}` : ''}`);
      return [];
    }

    const streams = [];
    const seen = new Set();
    for (const s of data.sources) {
      if (!s || !s.url) continue;
      const u = String(s.url);
      if (!/^https:\/\//.test(u) || seen.has(u)) continue;
      // Subtitle entries ride the subtitles channel, not stream cards
      if (s.type === 'subtitle' || s.quality === 'subtitle' || /\.(vtt|srt)(\?|$)/i.test(u)) continue;
      seen.add(u);
      const provider = String(s.name || 'Videasy').replace(/^VidEasy\s*•\s*/i, '').trim() || 'Videasy';
      const q = String(s.quality || 'Auto').replace(/\s*HLS\s*$/i, '').trim() || 'Auto';
      // The provider's own playback headers are REQUIRED (vidy.st Origin/
      // Referer — measured 403 without, 200 #EXTM3U with).
      const hdrs = { 'User-Agent': CHROME_UA };
      if (s.headers && typeof s.headers === 'object') {
        for (const k of ['Origin', 'Referer', 'User-Agent', 'Accept']) {
          if (s.headers[k]) hdrs[k] = s.headers[k];
        }
      }
      streams.push({
        url: u,
        quality: q,
        title: `${q} · ${provider}`,
        name: 'VidEasy',
        headers: hdrs,
        subtitles: [],
      });
    }
    streams.sort((a, b) => qualityRank(b.quality) - qualityRank(a.quality));
    return streams;
  } catch (e) {
    console.error('[filmu] videasy-scrape error:', e?.message || e);
    return [];
  }
}

module.exports = { getStreams, getVideasyStreams };
