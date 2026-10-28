// src/source/AnikotoTV.js
// anikototv — anime with sub+dub HLS streams (an!koto platform, current domain)
//
// HISTORY: used the obfuscated nuvio/anikototv.cjs provider which scraped the
// OLD site structure and minted megaplay.buzz/stream/mal/{malId}/{ep}/{lang}
// embeds resolved via the legacy /stream/getSources endpoint. Measured
// 2026-10-12: that endpoint no longer returns a usable payload (0 results —
// the old chain is dead), while the rebuilt platform (user img_5123: proper
// browse URL https://anikototv.com/home/) delivers through the NEW chain.
//
// NEW CHAIN (Task 250 — shared with the Anikoto source):
//   provider src/nuvio/anikoto_chain.cjs:
//   /filter-index.json (catalog) → /watch/{slug}/ (player token F) →
//   play.anikototv.com/get/{F}.{ep}.{sv}.{lang} → AES-256-GCM unscramble →
//   megaplay.buzz/stream/s-N/{id}/{sub|dub} embeds → resolved by the Megaplay
//   extractor (getSourcesNew → decrypt → tree validation → /proxy + subs).
//
// Series-only + anime-gated (unchanged contract): the AniList-style catalog
// match is name-based, so non-anime titles (e.g. "House of the Dragon") must
// never reach the chain — the TMDB genre/language gate below keeps that
// guarantee. Long-running flat rows (One Piece) get TMDB season-sum absolute
// numbering; per-season rows (JJK S2) use the episode directly.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { installMegaplayShim } from '../nuvio/megaplay_decrypt.cjs';
import { createRequire } from 'module';
// Task 390 (audit-cf-run1: got-tier AnikotoTV): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

// megaplay.buzz's getSources/getSourcesNew returns an encrypted `enc` blob —
// the transparent shim restores the legacy shape for any consumer that still
// parses it (idempotent; shared with the other megaplay-based sources).
installMegaplayShim();

const require_ = createRequire(import.meta.url);
let _chain = null;
function getChain() {
  if (_chain) return _chain;
  try { _chain = require_('../nuvio/anikoto_chain.cjs'); }
  catch (e) {
    console.error(`[anikototv] failed to load chain provider: ${e?.message || e}`);
    return null;
  }
  return _chain;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// TMDB genre IDs for Animation (16) — present on all anime entries
const ANIMATION_GENRE_ID = 16;

// Check if TMDB content is actually anime by fetching its genres + language.
// Returns true if the content has the "Animation" genre OR original_language=ja.
// This prevents false matches from the name-based catalog search (which would
// otherwise return anime results for non-anime titles).
async function isAnimeContent(fetcher, ctx, tmdbId) {
  try {
    const type = tmdbId.season ? 'tv' : 'movie';
    const url = new URL(`https://api.themoviedb.org/3/${type}/${tmdbId.id}`);
    url.searchParams.set('api_key', TMDB_PRIMARY);
    const data = await fetcher.json(ctx, url);
    if (!data) return false;

    const genres = data.genres || [];
    if (genres.some(g => g.id === ANIMATION_GENRE_ID)) return true;
    if (data.original_language === 'ja') return true;

    return false;
  } catch {
    // If TMDB fetch fails, be permissive (don't block anime that might work)
    return true;
  }
}

// Long-running flat rows: TMDB S{s}E{e} → absolute episode via TMDB season sums.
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

export class AnikotoTV extends Source {
  constructor(fetcher) {
    super();
    this.id = 'anikototv';
    this.label = 'AnikotoTV';
    this.contentTypes = ['series']; // anime-only
    this.countryCodes = [CountryCode.multi, CountryCode.ja, CountryCode.en];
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

    // AnikotoTV is anime-only — requires season/episode
    if (!tmdbId.season) return [];

    // Non-anime content must never reach the name-based catalog search.
    const isAnime = await isAnimeContent(this.fetcher, ctx, tmdbId);
    if (!isAnime) return [];

    const seasonNum = Number(tmdbId.season) || 1;
    let rows;
    try { rows = await chain.getCatalog(); }
    catch (e) {
      console.log(`[anikototv] catalog failed: ${String(e?.message || e).slice(0, 80)}`);
      return [];
    }
    const row = chain.pickCatalogRow(rows, name, false, seasonNum);
    if (!row || !row.s) return [];

    // Episode number — per-season rows use the episode directly; flat
    // long-running rows need TMDB season-sum absolute numbering.
    const rowIsMarked = chain.seasonMarkRe(seasonNum)?.test(chain.normalizeTitle(row.n));
    const ep = (seasonNum > 1 && !rowIsMarked) ? await absoluteEpisode(tmdbId) : (Number(tmdbId.episode) || 1);

    let embeds;
    try { embeds = await chain.resolveEmbeds(row.s, ep); }
    catch (e) {
      console.log(`[anikototv] resolve failed for ${row.s} ep${ep}: ${String(e?.message || e).slice(0, 80)}`);
      return [];
    }
    if (embeds.length === 0) {
      console.log(`[anikototv] ${row.s} ep${ep}: 0 embeds (mock/404 upstream) — honest zero`);
      return [];
    }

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
