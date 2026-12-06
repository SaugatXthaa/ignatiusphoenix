// src/source/BollyFlix.js
// bollyflix.photo — movies & TV with multi-quality download links (up to 4K)
//
// Uses the BollyFlix scraper (src/nuvio/bollyflix.cjs) which:
//   1. Resolves the current BollyFlix domain from domains.json
//   2. Searches via /search/{title}
//   3. Fetches the post page → extracts download links from <h4>/<h5> headings
//   4. Resolves fastdl/gdflix links SERVER-SIDE to direct
//      video-downloads.googleusercontent.com streams (480p→2160p MKV)
//
// 2026-09: the scraper now resolves each fastdl link through the GDFlix
// /mfile/ instant-download POST (per-page key replay) so the cards ship
// DIRECT playable URLs instead of landing pages. Series posts resolve via
// fxlinks.rest/elinks pages → per-episode fastdl links → same mfile flow.
//
// Enriched metadata (like 4KHDHub):
//   - height: 480, 720, 1080, 2160 (from quality string)
//   - sourceType: 'BluRay' or 'WebDL' (from heading text)
//   - bytes: file size (from [520MB] / [1.5GB] in heading)
//   - countryCodes: [multi, hi, en] (BollyFlix content is Hindi-English)
//   - title: movie/show title with quality + host label

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import bytes from 'bytes';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { filterDeadStreams, withRetryOnEmpty } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'bollyflix.cjs');

// Cache the scraper module
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try {
    _scraperMod = require_(PROVIDER_PATH);
  } catch (e) {
    console.error(`[bollyflix] failed to load scraper: ${e?.message || e}`);
    return null;
  }
  return _scraperMod;
}

// Parse quality string to height
function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('2160') || s.includes('4k') || s.includes('uhd')) return 2160;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

// Parse file size string to bytes
function parseSize(size) {
  if (!size || typeof size !== 'string') return undefined;
  try {
    const b = bytes.parse(size);
    return b || undefined;
  } catch { return undefined; }
}

// Detect source type from heading text
function detectSourceType(text) {
  const lower = (text || '').toLowerCase();
  if (lower.includes('bluray') || lower.includes('brrip') || lower.includes('bdrip')) return 'BluRay';
  if (lower.includes('web-dl') || lower.includes('webdl') || lower.includes('webrip')) return 'WebDL';
  return 'WebDL';
}

export class BollyFlix extends Source {
  constructor(fetcher) {
    super();
    this.id = 'bollyflix';
    this.label = 'BollyFlix';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // 2026-10-12 (Task 254): bollyflix.free 301s to a .bi shell; the real
    // site moved to bollyflix.photo (search + posts verified live there).
    // 2026-12-07 (Task 661): .photo is DNS-dead; .church CF-403s every rung.
    // Measured-live canonical (tracker + sandbox search/posts verified):
    // new1.bollyflix.tours.
    this.baseUrl = 'https://new1.bollyflix.tours';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000; // 30min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Load the scraper module (cached)
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    // Task 59: inject the addon Fetcher as primary transport (Task 57
    // hdhub4u_v2 pattern) — https.request family:4 with built-in got-scraping
    // fallback on 403/CF; cuts the chain's CPU cost on Render 0.1 CPU.
    if (typeof mod.setTransport === 'function') mod.setTransport(this.fetcher);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        // Task 38: bounded retry-on-empty — gdflix/gateway windows transiently
        // fail the whole resolve; without retry the 60s negative cache hides
        // the recovery from users.
        // Task 59: budgets raised 20s/25s → 34s/34.5s (cold chains measured 33-34s). Production evidence
        // (merged /debug/stream Inception): the multi-quality gdflix mfile
        // chain needs 26-28s under 70-source contention on Render 0.1 CPU —
        // the old 25s outer race fired FIRST, returning null → zero cards
        // on first open (isolated runs land 5 cards in 3-7s). 32s still sits
        // under the resolver's 35s per-source cap / 40s client budget.
        withRetryOnEmpty(() => mod.getStreams(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode), { maxTotalMs: 34000, tag: 'bollyflix' }),
        new Promise(r => setTimeout(() => r(null), adapterGuardMs(ctx, 34500))),
      ]);
    } catch (e) {
      console.error(`[bollyflix] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Liveness gate: for series bundles the scraper emits fxlinks.rest/elinks/
    // landing pages ("EpisodeList" entries) that it never resolves further.
    // Those pages are WordPress shells whose real links load via JS — an mpv
    // player fetching one gets HTTP 200 text/html → "[mpv] unrecognized file
    // format". Probe each URL and drop HTML/erroring streams; the GDrive
    // (fastdlserver) direct links pass.
    const liveStreams = await filterDeadStreams(streams, { dropOnNetworkError: false });
    if (liveStreams.length === 0) {
      console.log(`[bollyflix] ${streams.length} stream(s) from scraper, 0 playable (all landing pages/dead)`);
      return [];
    }

    const results = [];
    const seenUrls = new Set();

    for (const s of liveStreams) {
      if (!s || !s.url || typeof s.url !== 'string') continue;
      if (!s.url.startsWith('http')) continue;
      if (seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);

      let url;
      try { url = new URL(s.url); } catch { continue; }

      const height = parseHeight(s.quality);
      const fileSize = parseSize(s.size);
      const sourceType = detectSourceType(s.title + ' ' + s.name);

      // Build display title
      const qualityLabel = s.quality || (height ? `${height}p` : 'Download');
      const hostLabel = s.name?.split(' ').pop() || 'GDrive';
      const displayTitle = `${title} (BollyFlix ${qualityLabel} ${hostLabel})`;

      results.push({
        url,
        meta: {
          countryCodes: [CountryCode.multi, CountryCode.hi, CountryCode.en],
          // Task 498: profile face — §10 replaces extras with real release-text tokens
          staticAudioFace: true,
          title: displayTitle,
          sourceId: this.id,
          sourceLabel: this.label,
          // Task 505: the scraper's GDFlix page-title release filename
          // ("Title Year Hindi 2160p HEVC WEB-DL ESub [BollyFlix].mkv") rides
          // the parse-only releaseName channel — enrichMeta/PTT/badges fill
          // every tag the name carries; absent tokens stay absent.
          ...(typeof s.filename === 'string' && s.filename && { releaseName: s.filename.slice(0, 200) }),
          ...(height && { height }),
          sourceType,
          ...(fileSize && { bytes: fileSize }),
          // Direct googleusercontent URLs need no Referer (plain browser UA
          // verified 200 video/mkv) — no nuvioReferer on purpose so
          // DirectStream passes them through untouched.
        },
      });
    }

    return results;
  }
}
