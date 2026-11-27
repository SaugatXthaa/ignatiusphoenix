// src/source/KatDrama.js
// new.katmoviehd.top (movies) + new.katdrama.my (TV) — Task 209
//
// User-uploaded draft (/home/z/my-project/upload/KatDrama.js) ported to the
// production .cjs layer (src/nuvio/katdrama.cjs — see that file for the RE
// chain + live measurements). This wrapper adds what the draft dropped:
//
// ENRICHED METADATA (parsed from the post/link labels the scraper carries):
//   - quality: 2160p/1080p/720p/480p from the matched label (4K-first sort)
//   - codec: HEVC for x265/HEVC markers, x264 otherwise
//   - sourceType: BluRay / WEB-DL / HDRip / WebRip / HDTS markers
//   - HDR: HDR10 / DolbyVision markers
//   - audioLabel: Dual-Audio / Multi-Audio / Hindi / English / Telugu …
//   - fileSize: [3.4GB]-style markers when present
//   - anime: TMDB genre 16 / original_language=ja → [SUB+DUB] tag + ja codes
//
// ROUTING (the playability contract):
//   - hubcloud/gdflix PAGE urls ship raw with meta.sourceId=katdrama →
//     NuvioExtractor returns [] on HUB_HOST_PATTERN hosts → registry hands
//     them to HubExtractor, which resolves real direct-file finals with the
//     Task 199 range-proxy handling. The draft's own hubcloud final resolver
//     was measured shipping DEAD pixeldrain links (404 {"success":false});
//     pixeldrain finals are banned in the .cjs layer.
//   - mnmcloud/gofile direct finals ship as plain cards (no Referer needed).

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'katdrama.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[katdrama] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('2160') || s.includes('4k')) return 2160;
  if (s.includes('1440')) return 1440;
  if (s.includes('1080')) return 1080;
  if (s.includes('720')) return 720;
  if (s.includes('480')) return 480;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

// Enrichment markers parsed from the KatDrama post/link labels
function detectCodec(label, height) {
  const s = String(label || '').toLowerCase();
  if (s.includes('x265') || s.includes('hevc') || s.includes('h.265')) return 'HEVC';
  if (s.includes('x264') || s.includes('h.264') || s.includes('avc')) return 'x264';
  return height >= 2160 ? 'HEVC' : 'x264';
}

function detectSourceType(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('bluray') || s.includes('blu-ray') || s.includes(' bd')) return 'BluRay';
  if (s.includes('web-dl') || s.includes('webdl') || s.includes(' web ')) return 'WebDL';
  if (s.includes('webrip')) return 'WebRip';
  if (s.includes('hdts') || s.includes('camrip') || s.includes(' hcts')) return 'HDTS';
  if (s.includes('hdrip') || s.includes('web-dl')) return 'HDRip';
  return 'WebDL';
}

function detectHdr(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('dolby vision') || s.includes('dolbyvision') || s.includes(' dv')) return 'DolbyVision';
  if (s.includes('hdr10+') || s.includes('hdr10plus')) return 'HDR10+';
  if (s.includes('hdr')) return 'HDR10';
  return '';
}

function detectAudio(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('multi audio') || s.includes('multi-audio')) return 'Multi-Audio';
  if (s.includes('dual audio') || s.includes('dual-audio')) return 'Dual-Audio';
  for (const [marker, name] of [['hindi', 'Hindi'], ['tamil', 'Tamil'], ['telugu', 'Telugu'], ['bengali', 'Bengali'], ['english', 'English']]) {
    if (s.includes(marker)) return name;
  }
  return '';
}

function detectFileSize(label) {
  const m = String(label || '').match(/\[?((?:\d+(?:\.\d+)?)\s*(?:gb|mb))\]?/i);
  return m ? m[1].replace(/\s+/g, '') : undefined;
}

// Detect anime via TMDB genres + original language (MoviesDriveV2 pattern)
async function isAnimeContent(fetcher, ctx, tmdbId) {
  try {
    const type = tmdbId.season ? 'tv' : 'movie';
    const url = new URL(`https://api.themoviedb.org/3/${type}/${tmdbId.id}`);
    const { TMDB_PRIMARY } = await import('../utils/site-secrets.cjs');
    url.searchParams.set('api_key', TMDB_PRIMARY);
    const data = await fetcher.json(ctx, url);
    if (!data) return false;
    if ((data.genres || []).some((g) => g.id === 16)) return true;
    if (data.original_language === 'ja') return true;
    return false;
  } catch {
    return false;
  }
}

export class KatDrama extends Source {
  constructor(fetcher) {
    super();
    this.id = 'katdrama';
    this.label = 'KatDrama';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // Task 598: instance tags mirror the curated SOURCE_TAGS row (the monitor
    // and any future class branch read the instance, not addonConfig).
    this.tags = ['Hindi', 'Dual Audio', 'Series', 'Direct'];
    this.baseUrl = 'https://new.katmoviehd.top';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);
    const isAnime = await isAnimeContent(this.fetcher, ctx, tmdbId);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    // Search+post+touchme+playlist chain: ~4-10s measured. The .cjs sweep
    // self-deadlines at 28s; this race keeps the wrapper inside the 35s cap.
    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          // Task 255: gofile store finals need this origin for the
          // /proxy+accountToken-cookie wrap (the new store gate).
          hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 32000))),
      ]);
    } catch (e) {
      console.error(`[katdrama] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enriched = streams.map((s) => {
      const label = s._label || '';
      const height = parseHeight(s.quality) || 1080;
      const codec = detectCodec(label, height);
      const sourceType = detectSourceType(label);
      const hdr = detectHdr(label);
      const audioLabel = detectAudio(label) || (isAnime ? 'Japanese + English' : 'Dual-Audio');
      const fileSize = detectFileSize(label);

      const hdrTag = hdr ? ` ${hdr}` : '';
      const displayTitle = `[KatDrama ${height}p ${sourceType} ${codec}${hdrTag} ${audioLabel}]${isAnime ? ' [SUB+DUB]' : ''}`;

      const countryCodes = isAnime
        ? [CountryCode.multi, CountryCode.ja, CountryCode.en]
        : audioLabel === 'English' ? [CountryCode.multi, CountryCode.en]
        : audioLabel === 'Hindi' ? [CountryCode.multi, CountryCode.hi]
        : [CountryCode.multi, CountryCode.hi, CountryCode.en];

      return {
        url: s.url,
        quality: height + 'p',
        title: displayTitle,
        name: 'KatDrama - ' + (s.quality || height + 'p'),
        size: fileSize,
        // hub pages: HubExtractor needs NO extra headers; direct finals keep
        // their own UA via meta (mnmcloud/gofile set them in the .cjs).
        _countryCodes: countryCodes,
        _sourceType: sourceType,
        _codec: codec,
        _hdr: hdr,
        // Task 505: the site's raw link-label release text rides the
        // releaseName passthrough channel — enrichMeta/PTT/badges parse the
        // tags it carries beyond the discrete fields detected above.
        ...(label && { releaseName: label.slice(0, 200) }),
        _fileSize: fileSize,
        _isAnime: isAnime,
        _hubPage: s._hubPage === true,
      };
    });

    // Dedupe (hub pages may repeat across link families)
    const seen = new Set();
    const deduped = enriched.filter((s) => {
      const key = String(s.url).split('?')[0];
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const results = buildStreamResults({
      streams: deduped,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    for (const r of results) {
      const m = deduped.find((s) => s.url === r.url.href);
      if (!m) continue;
      if (m._countryCodes) {
        r.meta.countryCodes = m._countryCodes;
        // Task 498: the map is a 2-language profile (English/Hindi only) — §10
        // replaces extras with the real release-text tokens (the per-title
        // detectAudio audioLabel rides in the display title)
        r.meta.staticAudioFace = true;
      }
      if (m._sourceType) r.meta.sourceType = m._sourceType;
      if (m._codec) r.meta.codec = m._codec;
      if (m._hdr) r.meta.hdr = m._hdr;
      // (bytes already parsed numerically from s.size inside buildStreamResults —
      //  do NOT overwrite with the raw label string here: bytes.format("3.4GB")
      //  renders "💾 null" — Task 209 measured bug in the first integration cut)
      if (m._isAnime) {
        r.meta.audioLabel = 'Japanese + English';
        r.meta.isMultiAudio = true;
      }
    }

    console.log(`[katdrama] ${results.length} card(s)${isAnime ? ' [anime]' : ''} (${mediaType})`);
    return results;
  }
}
