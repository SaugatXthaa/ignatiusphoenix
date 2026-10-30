// src/source/Anikoto.js
// an!koto — anime-only streaming (TV, Movie, OVA, ONA, Special)
//
// HISTORY: the source originally scraped anikoto.cz (search → watch page
// data-id → /ajax/episode/list vrf → /ajax/server/list → megaplay embeds).
// 2026-10: anikoto.cz CF-challenges server fetches (measured: curl AND
// got-scraping both get the challenge page), while the SAME platform answers
// clean at anikototv.com (user img_5123, "for anikototv here is the proper
// url https://anikototv.com/home/") with a rebuilt Tailwind UI.
//
// NEW CHAIN (Task 250, cracked from the live site — provider:
// src/nuvio/anikoto_chain.cjs, every step measured):
//   1. /filter-index.json  → the site's own search index (7978 rows, 6h cache)
//   2. /watch/{slug}/      → per-title player token F + episode data-nums
//   3. play.anikototv.com/get/{F}.{ep}.{sv}.{lang}  → {mode:"embed",info}
//   4. AES-256-GCM unscramble(info) → megaplay.buzz/stream/s-N/{id}/{sub|dub}
//   5. The Megaplay extractor resolves the embed (getSourcesNew → decrypt →
//      full HLS tree validation → /proxy with Referer → proxied VTT subs).
//
// Stremio passes IMDb IDs; we resolve TMDB → name, then match the catalog
// (season-aware: the catalog models seasons as separate rows — TMDB S2E5 must
// pick the "… Season 2" row and use episode 5 directly; long-running flat rows
// like One Piece get TMDB season-sum absolute numbering).
//
// SUB and DUB are separate /get/ languages; each decrypts to its own megaplay
// embed (JJK S1E1 measured: sub + dub both 1080p HLS, sub carries 9 VTT
// tracks, dub 1 — the extractor proxies them).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { createRequire } from 'module';
// Task 390 (audit-cf-run1: got-tier Anikoto): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

const require_ = createRequire(import.meta.url);
let _chain = null;
function getChain() {
  if (_chain) return _chain;
  try { _chain = require_('../nuvio/anikoto_chain.cjs'); }
  catch (e) {
    console.error(`[anikoto] failed to load chain provider: ${e?.message || e}`);
    return null;
  }
  return _chain;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Long-running flat rows (One Piece: one row, tt=1180, seasons folded in):
// TMDB S{s}E{e} → absolute episode = sum(ep_counts of TMDB seasons < s) + e.
async function absoluteEpisode(tmdbId) {
  const seasonNum = Number(tmdbId.season) || 1;
  const episodeNum = Number(tmdbId.episode) || 1;
  if (seasonNum <= 1) return episodeNum;
  try {
    const { gotScraping } = await import('got-scraping');
    const url = `https://api.themoviedb.org/3/tv/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
    assertPublicProbeEntry(url);
    const r = await gotScraping.get(url, {
      headers: { 'User-Agent': UA, 'Accept': 'application/json' },
      timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
    });
    assertPublicFinalHopUrl(r && r.url);
    if (r.statusCode !== 200) return episodeNum;
    const data = JSON.parse(r.body);
    let abs = 0;
    for (const s of (data.seasons || [])) {
      const sn = Number(s.season_number);
      if (!Number.isFinite(sn) || sn <= 0 || sn >= seasonNum) continue;
      abs += Number(s.episode_count) || 0;
    }
    return abs > 0 ? abs + episodeNum : episodeNum;
  } catch { return episodeNum; }
}

export class Anikoto extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anikoto';
    this.label = 'Anikoto';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ja];
    this.baseUrl = 'https://anikototv.com';
    this.fetcher = fetcher;
    // The emitted megaplay embed URLs are stable; the Megaplay extractor
    // re-resolves + revalidates the m3u8 tree on its own 3min TTL.
    this.ttl = 10 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const chain = getChain();
    if (!chain) return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Step 1: catalog search (season-aware row pick)
    const seasonNum = Number(tmdbId.season) || 1;
    let rows;
    try { rows = await chain.getCatalog(); }
    catch (e) {
      console.log(`[anikoto] catalog failed: ${String(e?.message || e).slice(0, 80)}`);
      return [];
    }
    const wantMovie = !tmdbId.season;
    const row = chain.pickCatalogRow(rows, name, wantMovie, seasonNum);
    if (!row || !row.s) return [];

    // Step 2: episode number — season-rows use the episode directly;
    // flat long-running rows need TMDB season-sum absolute numbering.
    let ep;
    const rowIsMarked = chain.seasonMarkRe(seasonNum)?.test(chain.normalizeTitle(row.n));
    if (wantMovie) ep = 1; // doc semantics: missing episode defaults to 1
    else if (seasonNum > 1 && !rowIsMarked) ep = await absoluteEpisode(tmdbId);
    else ep = Number(tmdbId.episode) || 1;

    // Step 3: mint megaplay embeds (sub + dub, wired servers only)
    let embeds;
    try { embeds = await chain.resolveEmbeds(row.s, ep); }
    catch (e) {
      console.log(`[anikoto] resolve failed for ${row.s} ep${ep}: ${String(e?.message || e).slice(0, 80)}`);
      return [];
    }
    if (embeds.length === 0) {
      console.log(`[anikoto] ${row.s} ep${ep}: 0 embeds (mock/404 upstream) — honest zero`);
      return [];
    }

    // Step 4: emit embed rows — the Megaplay extractor turns these into
    // playable /proxy cards with subtitles (sub carries the full VTT set).
    const results = [];
    const seen = new Set();
    for (const e of embeds) {
      if (seen.has(e.url)) continue;
      seen.add(e.url);
      const isDub = e.lang === 'dub';
      results.push({
        url: new URL(e.url),
        meta: {
          countryCodes: isDub ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
          title: `${title} (${isDub ? 'Dub' : 'Sub'} · ${e.server})`,
          sourceId: this.id,
          sourceLabel: this.label,
        },
      });
    }
    return results;
  }
}
