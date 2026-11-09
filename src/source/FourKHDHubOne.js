// src/source/FourKHDHubOne.js
// 4khdhub — movies & TV series with HubCloud/HubDrive download links (up to 4K)
//
// Task 186: label renamed '4KHDHub.one' → '4KHDHub' (user request: after the
// Task 185 removal of the duplicate '4khdhub' registration, the SURVIVING
// source should carry the plain '4KHDHub' name; A/B probe proved the removed
// and surviving registrations served IDENTICAL URL sets — same shared
// scraper, same site). Internal id stays 'fourkhdhubone' (config-sync /
// SOURCE_ADDED_AT contract stability). Upstream site remains 4khdhub.one.
//
// This source uses 4khdhub.one which has a different site structure.
//
// Flow:
//   1. Search via /?s={title} (HTML, no CF challenge)
//   2. Match by title + year (movies) or season (TV)
//   3. For movies: extract hubcloud.ist / hubdrive.tips links with quality
//   4. For series: filter by season+episode, extract links
//   5. HubExtractor resolves hubcloud/hubdrive → direct CDN URLs
//
// Enriched metadata (like 4KHDHub):
//   - height: 480, 720, 1080, 2160 (from quality badge)
//   - sourceType: 'BluRay' or 'WebDL' (from quality text)
//   - bytes: file size (from badge)
//   - countryCodes: [multi, hi, en] (dual audio content)
//   - title: movie/show title with quality + host label

import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import bytes from 'bytes';
import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', '4khdhub_one.cjs');
const HUB_EXTRACTOR_PATH = path.join(__dirname, '..', 'nuvio', 'hub_extractor.cjs');

// Cache the scraper module
let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[4khdhubone] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

// Cache the hub_extractor (CommonJS — resolves hubcloud → googleusercontent)
let _hubExt = null;
function getHubExtractor() {
  if (_hubExt) return _hubExt;
  try { _hubExt = require_(HUB_EXTRACTOR_PATH); }
  catch (e) { console.error(`[4khdhubone] failed to load hub_extractor: ${e?.message || e}`); }
  return _hubExt;
}

function parseHeight(q) {
  if (!q) return undefined;
  const s = String(q).toLowerCase();
  if (s.includes('2160') || s.includes('4k') || s.includes('uhd')) return 2160;
  const m = s.match(/(\d{3,4})/);
  return m ? parseInt(m[1]) : undefined;
}

function parseSize(size) {
  if (!size || typeof size !== 'string') return undefined;
  try { return bytes.parse(size) || undefined; } catch { return undefined; }
}

function detectSourceType(text) {
  const lower = (text || '').toLowerCase();
  if (lower.includes('bluray') || lower.includes('remux') || lower.includes('bdrip')) return 'BluRay Remux';
  if (lower.includes('web-dl') || lower.includes('webdl') || lower.includes('webrip')) return 'WebDL';
  return 'BluRay';
}

export class FourKHDHubOne extends Source {
  constructor(fetcher) {
    super();
    this.id = 'fourkhdhubone';
    this.label = '4KHDHub';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    this.baseUrl = 'https://4khdhub.one';
    this.fetcher = fetcher;
    this.ttl = 30 * 60 * 1000; // 30min
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      // Task 49: NO internal race — same fix as FourKHDHub (Task 48 fix6
      // pattern): a fired race discards the eventual result and keeps the
      // 15min cache empty, forcing full-cold re-runs on every refresh.
      // Task 57: fetcher+ctx threading (merged-resolve DNS-stall fix — see
      // FourKHDHub / 4khdhub_one.cjs).
      streams = await mod.getStreams(tmdbId.id, mediaType, tmdbId.season, tmdbId.episode, { fetcher: this.fetcher, ctx });
    } catch (e) {
      console.error(`[4khdhubone] getStreams error: ${e?.message || e}`);
      return [];
    }

    if (!Array.isArray(streams) || streams.length === 0) return [];

    const results = [];
    const seenUrls = new Set();

    // Return raw hubcloud.ist URLs — the ESM HubExtractor → HubCloud
    // extractor pipeline handles them downstream. The HubCloud extractor
    // returns: 10Gbps (pixel.hubcloud.cx), Download File (workers.dev),
    // and PixelDrain (pixeldrain.dev).
    // StreamResolver filters out pixel.hubcloud.cx / gpdl.hubcloud.cx
    // (the 10Gbps CDN redirects) — so only Download File (workers.dev)
    // and PixelDrain (pixeldrain.dev) streams survive. This effectively
    // filters out 10Gbps and keeps FSL/FSLv2/PixelDrain/Download streams.
    for (const s of streams) {
      if (!s || !s.url || typeof s.url !== 'string') continue;
      if (!s.url.startsWith('http')) continue;
      if (seenUrls.has(s.url)) continue;
      seenUrls.add(s.url);

      let url;
      try { url = new URL(s.url); } catch { continue; }

      const height = parseHeight(s.quality);
      const fileSize = parseSize(s.size);
      const sourceType = detectSourceType(s.quality + ' ' + s.name);

      // Build display title like 4KHDHub format
      const qualityLabel = s.quality || (height ? `${height}p` : 'Download');
      const sizeLabel = s.size ? ` [${s.size}]` : '';
      const hostLabel = s.host || s.text?.replace('Download ', '') || '';
      const displayTitle = `${title} (4KHDHub ${qualityLabel} ${hostLabel})${sizeLabel}`;

      results.push({
        url,
        format: Format.mp4,
        meta: {
          countryCodes: [CountryCode.multi, CountryCode.hi, CountryCode.en],
          // Task 498: profile face — §10 replaces extras with real release-text tokens
          staticAudioFace: true,
          title: displayTitle,
          sourceId: this.id,
          sourceLabel: this.label,
          // Task 505: the site's raw .file-title release filename rides the
          // parse-only releaseName channel (the same field playimdb/imdbplay/
          // antarctica/persianstremio already stamp, nuvioHelpers:414).
          // enrichMeta §8b/§8c + PTT §12 + the badge gist fill EVERY tag the
          // name carries (IMAX / NF→Netflix / HDR / DoVi / group / …); a name
          // without a tag stays tagless — nothing invented, nothing hardcoded.
          ...(typeof s.fileTitle === 'string' && s.fileTitle && { releaseName: s.fileTitle.slice(0, 200) }),
          ...(height && { height }),
          sourceType,
          ...(fileSize && { bytes: fileSize }),
          ...(hostLabel && { subSource: hostLabel }),
        },
      });
    }

    return results;
  }
}
