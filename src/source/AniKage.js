// src/source/AniKage.js
// anikage.cc — anime-only streaming with clean JSON API + direct HLS
//
// Task 140 re-verification (user-supplied updated scraper, re-probed live):
//   1. Search: GET /api/media/anime/search?q={query}&limit=5 (NEW endpoint)
//      → {data:[{slug, anilistId, title:{english,romaji,native}, ...}]}
//      Fallback rung: GET /api/media/anime/browse?q={query} (old endpoint,
//      still 200 — kept per the fallback-rung rule)
//   2. Sources: GET /api/media/anime/{slug}/episodes/{N}/sources?provider={id}&lang={sub|dub}
//      → {sources:[{url=TOKEN, quality, isM3U8}], subtitles:[{file=TOKEN, label, kind}]}
//   3. The source.url is a TOKEN — build the direct URL on the NEW base:
//      - HLS:  https://og.bakayaro.live/m3u8/{token}
//      - file: https://og.bakayaro.live/stream/{token}
//      (old base prox.anicore.tv no longer emitted by the site's own player)
//   4. og.bakayaro.live is HEADER-GATED (measured live: header-free fetch →
//      403 body "forbidden origin"; with Referer https://anikage.cc → 200
//      real HLS master + real WEBVTT subs — Referer ALONE suffices, Origin
//      optional). Cards ship the RAW stream URL + requestHeaders.Referer;
//      the AnimeDirect extractor claims og.bakayaro.live and routes through
//      /proxy with the Referer (repo-canonical anime direct-HLS pattern —
//      self-built /proxy card URLs would match no extractor and get dropped).
//
// Providers probed live on Frieren S1E1 (2026-09-30, sources×lang):
//   koto ✓ (sub 1 src + 9 subs / dub 1 src)   kiwi ✓ (sub 1+9 / dub 1+14)
//   wave ✓ (Vidplay; sub 1 / dub 1+9 subs)    dib ✓ (SR; sub 1 / dub 1+9)
//   neko ✗ (0 sources both langs — dead, dropped)
//   megg ✗ EXCLUDED BY MEASUREMENT: serves a 423MB MP4 with a lying
//      content-type (image/jpeg) — the /proxy /stream/ path would fully
//      buffer it (HEAD content-type check is defeated by the lie) → OOM
//      risk on Render's 512MB tier, on top of the historic megg 502s
//      (tokens expiring mid-play). Only /m3u8/ (true HLS) providers ship.
//
// Both SUB and DUB streams are returned when available (Japanese audio +
// subs / English audio), with the site's multi-language subtitle tracks.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { findCountryCodes, iso639FromCountryCode } from '../utils/language.js';
import { Source } from './Source.js';
// Task 390 (audit-cf-run1: got-tier AniKage): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const BASE_URL = 'https://anikage.cc';
// Task 140: stream base moved from prox.anicore.tv to og.bakayaro.live
// (measured: bakayaro serves the tokens the current /sources API returns).
const STREAM_BASE = 'https://og.bakayaro.live';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Task 140 — measured provider roster (see header). HLS-only, order =
// reliability (koto often 1080p first, then kiwi, wave (Vidplay), dib (SR)).
const PROVIDER_PRIORITY = ['koto', 'kiwi', 'wave', 'dib'];
const LANGS = ['sub', 'dub'];

// Normalize for fuzzy title matching
const normalize = (s) => (s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

async function apiGet(path) {
  const { gotScraping } = await import('got-scraping');
  const url = path.startsWith('http') ? path : BASE_URL + path;
  // Cloudflare challenges some AniKage endpoints with 403 "Just a moment..."
  // for plain fetch. got-scraping with a full Chrome header set (sec-ch-ua,
  // sec-fetch-*, accept-language) passes — re-verified live in Task 140 on
  // the NEW /search endpoint AND the sources endpoints.
  try {
    assertPublicProbeEntry(url);
    const res = await gotScraping.get(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': BASE_URL + '/',
        'Origin': BASE_URL,
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'cors',
        'Sec-Fetch-Site': 'same-origin',
      },
      timeout: { request: 25000 },
      throwHttpErrors: false,
      headerGeneratorOptions: {
        browsers: ['chrome'],
        devices: ['desktop'],
        operatingSystems: ['windows'],
      },
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return null;
    try { return JSON.parse(res.body.toString()); } catch { return null; }
  } catch {
    return null;
  }
}

// Ship-time stream validation (fail-honest, rule 27): fetch the master with
// the playtime header set and only ship tokens that return #EXTM3U right now.
// Task 140 measured: provider backends flap INDEPENDENTLY (kiwi 502s on movie
// titles while koto/wave/dib stay 200 on the SAME slug+episode — and the same
// kiwi token class works fine on series). A dead token must never become a
// card; the player cannot retry providers itself.
//
// Task 143 — TWO-LEVEL validation. Production evidence for walking one level
// deeper: (a) the bakayaro gateway intermittently serves BROKEN masters for
// some sessions — e.g. a 513-byte playlist whose only entry is an I-FRAME
// line (zero playable variant children), which passes the master-level check
// and then fails in the player as an empty/unplayable stream; (b) some
// gateway states serve masters whose variant entries (index-fN-v1-a1.m3u8
// style, host-relative with no token) 400 "invalid payload" on fetch — the
// user's player surfaced these as `hls: Empty segment` playback errors. The
// master must now carry at least one real child line AND that first variant
// must itself answer 200 #EXTM3U before the card can ship.
async function validateStream(streamUrl) {
  const { gotScraping } = await import('got-scraping');
  const playHeaders = {
    'User-Agent': UA,
    'Accept': '*/*',
    'Referer': BASE_URL + '/',
  };
  try {
    assertPublicProbeEntry(streamUrl);
    const res = await gotScraping.get(streamUrl, {
      headers: playHeaders,
      timeout: { request: 10000 },
      throwHttpErrors: false,
      headerGeneratorOptions: {
        browsers: ['chrome'],
        devices: ['desktop'],
        operatingSystems: ['windows'],
      },
    });
    assertPublicFinalHopUrl(res && res.url);
    if (res.statusCode !== 200) return false;
    const masterText = res.body.toString();
    if (!masterText.trimStart().startsWith('#EXTM3U')) return false;
    // Level 2: first real child line (a variant playlist reference)
    const childLine = masterText.split('\n').map(l => l.trim())
      .find(l => l && !l.startsWith('#'));
    if (!childLine) return false; // no playable children — broken master
    let variantUrl;
    try { variantUrl = new URL(childLine, streamUrl).href; } catch { return false; }
    assertPublicProbeEntry(variantUrl); // absolute childLine adopted from the upstream master
    const vRes = await gotScraping.get(variantUrl, {
      headers: playHeaders,
      timeout: { request: 10000 },
      throwHttpErrors: false,
      headerGeneratorOptions: {
        browsers: ['chrome'],
        devices: ['desktop'],
        operatingSystems: ['windows'],
      },
    });
    assertPublicFinalHopUrl(vRes && vRes.url);
    if (vRes.statusCode !== 200) return false;
    return vRes.body.toString().trimStart().startsWith('#EXTM3U');
  } catch {
    return false;
  }
}

// Map a subtitle label ("Arabic", "English", "Spanish-Latino", ...) to an
// ISO-639-ish language code for Stremio's subtitle track metadata.
// Task 150 — deadline-bounded mint (AniKage twin of the Animo fix; measured
// failure class: the resolver races every source at 35s and DISCARDS all
// partials when it fires, so upstream latency creep turns a slow full mint
// into ZERO shipped cards even though the chains themselves are fine).
// The batch loop races a self-deadline anchored at handle start; when it
// fires the source RESOLVES with the completed combos (complete cards only
// — per-combo fetch+validation is atomic) and abandons the stragglers.
// Fast upstreams are unaffected (deadline > full-mint time).
// Task 150b: default tuned 15s → 20s (AniKage twin of the Animo bump —
// first-response card count up, still well inside the 35s resolver cap).
const MINT_DEADLINE_MS = Math.max(2_000, parseInt(process.env.ANIKAGE_MINT_DEADLINE_MS, 10) || 20_000);
// Task 151b (AniKage twin of the Animo aggregate-zero fix): batch 1 awaited
// up to 25s (inside the 35s race) instead of the 5s grace — under 0.1-CPU
// contention the grace race-out resolved [] → empty-cache ladder lockout.
// Batches 2+ stay deadline-bounded as before.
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

export class AniKage extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anikage';
    this.label = 'AniKage';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = BASE_URL;
    this.fetcher = fetcher;
    // Override the default 12h TTL — AniKage stream tokens expire quickly
    // (within minutes). Caching stale tokens causes 404 errors on playback.
    this.ttl = 3 * 60 * 1000; // 3min
  }

  async handleInternal(ctx, _type, id) {
    const handleT0 = Date.now(); // Task 150: mint deadline anchor
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);

    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Step 1: Search for the anime (season-aware)
    const slug = await this.findSlug(name, originalName, tmdbId.season);
    if (!slug) return [];

    // Step 2: Fetch episodes list
    const epData = await apiGet(`/api/media/anime/${slug}/episodes`);
    // API returns either an array of episodes directly, or an object
    // with an `episodes` field. Handle both forms.
    const episodes = Array.isArray(epData) ? epData : (epData?.episodes || []);
    if (!episodes.length) return [];

    // Step 3: Find the requested episode
    const targetEp = tmdbId.season ? (tmdbId.episode || 1) : 1;
    // Task 621 audit (run-16, M5): season-path exact-match or honest empty —
    // the `|| episodes[0]` fallback shipped episode 1's bytes under the
    // requested episode's title (the wrong-content class). Movie requests
    // (no season) keep the single-entry default.
    const episode = tmdbId.season ? episodes.find(ep => ep.number === targetEp) : episodes[0];
    if (!episode) return [];

    // Step 4: For each measured provider × sub/dub, fetch sources.
    // Mint+validate in batches of 2 — paced minting is rate-limit friendly
    // (the API soft-limits rapid bursts) and the per-token validation below
    // drops dead sessions before they can become cards.
    const combos = PROVIDER_PRIORITY.flatMap((provider) => LANGS.map((lang) => ({ provider, lang })));
    // Task 150: deadline-bounded mint — the resolver discards everything on
    // its 35s race, so one slow provider burst must not void the whole
    // source (same measured failure class as the Animo overrun).
    const providerResults = await mintBatches(
      combos,
      async ({ provider, lang }) => {
        try {
          const sourcesData = await apiGet(
            `/api/media/anime/${slug}/episodes/${episode.number}/sources?provider=${provider}&lang=${lang}`
          );
          if (!sourcesData?.sources?.length) return { provider, lang, sourcesData: null };
          // Validate every token in the batch before it can become a card.
          const alive = await Promise.all(
            sourcesData.sources.map((s) => {
              if (!s?.url) return Promise.resolve(false);
              const isHls = s.isM3U8 !== false;
              return validateStream(`${STREAM_BASE}${isHls ? '/m3u8/' : '/stream/'}${s.url}`);
            })
          );
          sourcesData.sources = sourcesData.sources.filter((_, idx) => alive[idx]);
          return { provider, lang, sourcesData };
        } catch {
          return { provider, lang, sourcesData: null };
        }
      },
      handleT0
    );

    // Step 5: Build proxied cards with subtitles.
    const results = [];
    const seenUrls = new Set();
    const seenLabels = new Set();

    for (const { provider, lang, sourcesData } of providerResults) {
      const sources = sourcesData?.sources || [];
      for (const source of sources) {
        if (!source?.url) continue;

        // Build the direct stream URL from the token. isM3U8 defaults to
        // true (uploaded scraper contract: only an explicit false means a
        // plain file) — /m3u8/ paths are the measured, safe shape; the
        // 423MB-file buffering hazard lives on megg-style /stream/ files,
        // and megg is excluded above.
        const isHls = source.isM3U8 !== false;
        const streamUrl = `${STREAM_BASE}${isHls ? '/m3u8/' : '/stream/'}${source.url}`;

        let parsed;
        try { parsed = new URL(streamUrl); } catch { continue; }
        if (seenUrls.has(parsed.href)) continue;
        seenUrls.add(parsed.href);

        const audioLabel = lang === 'dub' ? 'Dub' : 'Sub';
        const countryCodes = lang === 'dub'
          ? [CountryCode.multi, CountryCode.en]
          : [CountryCode.multi, CountryCode.ja];

        const labelKey = `${provider}_${lang}_${source.quality || 'auto'}`;
        if (seenLabels.has(labelKey)) continue;
        seenLabels.add(labelKey);

        // Parse height from quality string (e.g. "1080p" → 1080,
        // "hardsub HD-1" → 720, "Vidplay" → none — the Task 137 metaProbe
        // then fills real resolution/bandwidth from the master manifest).
        const qualityStr = String(source.quality || '');
        let height;
        const resMatch = qualityStr.match(/(\d{3,4})p?/);
        if (resMatch) height = parseInt(resMatch[1]);
        else if (qualityStr.includes('HD')) height = 720;

        // Multi-language subtitle tracks (measured: 9-14 per provider/lang,
        // Arabic/English/...). The VTT files sit on the same header-gated
        // base → ship them as in-source-proxied URLs (Stremio cannot send
        // custom headers itself; meta.subtitles bypasses the extractor
        // chain untouched — Itachi precedent).
        const subs = (sourcesData?.subtitles || [])
          .filter(s => s && s.file && !/thumbnail/i.test(String(s.kind || '')))
          .map(s => {
            const subProxy = new URL('/proxy', ctx.hostUrl);
            subProxy.searchParams.set('url', `${STREAM_BASE}/stream/${s.file}`);
            subProxy.searchParams.set('referer', BASE_URL + '/');
            const label = String(s.label || 'Subtitle').trim();
            return {
              id: subtitleLangCode(label).slice(0, 8),
              url: subProxy.href,
              lang: subtitleLangCode(label),
              label,
            };
          });

        results.push({
          url: parsed,
          format: isHls ? Format.hls : Format.mp4,
          // AnimeDirect claims og.bakayaro.live and proxies with this Referer.
          requestHeaders: { Referer: BASE_URL + '/' },
          meta: {
            countryCodes,
            title: `${title} (${audioLabel} · ${provider} · ${source.quality || 'HD'})`,
            sourceId: this.id,
            sourceLabel: this.label,
            ...(height && { height }),
            ...(subs.length > 0 && { subtitles: subs }),
          },
        });
      }
    }

    return results;
  }

  // Search AniKage by name and return the slug of the best match.
  // Task 140: primary endpoint is the site's NEW /search; the old /browse
  // stays as a fallback rung (measured still-alive, 9 results for frieren).
  async findSlug(name, originalName, season) {
    const queries = [];
    if (season != null && season > 1) queries.push(`${name} Season ${season}`);
    if (name) queries.push(name);
    if (originalName && originalName !== name) queries.push(originalName);

    const nameNorm = normalize(name);

    for (const query of queries) {
      for (const endpoint of ['search', 'browse']) {
        const data = await apiGet(`/api/media/anime/${endpoint}?q=${encodeURIComponent(query)}&limit=5`);
        const rows = data?.data;
        if (!Array.isArray(rows) || !rows.length) continue;

        let best = null;
        let bestScore = 0;
        for (const r of rows) {
          const titles = [
            r.title?.english,
            r.title?.romaji,
            r.title?.native,
            r.title?.userPreferred,
          ].filter(Boolean);
          for (const t of titles) {
            const tNorm = normalize(t);
            if (!tNorm) continue;
            let score = 0;
            if (tNorm === nameNorm) score = 100;
            else if (tNorm.includes(nameNorm) || nameNorm.includes(tNorm)) {
              score = Math.min(tNorm.length, nameNorm.length) / Math.max(tNorm.length, nameNorm.length) * 90;
            }
            if (score > bestScore) {
              bestScore = score;
              best = r;
            }
          }
        }

        if (best && bestScore >= 60) return best.slug;
      }
    }

    return null;
  }
}
