// src/source/MkvDrama.js — Task 646
// mkvdrama.net — the owner-pointed source (github.com/Dhairya3391/mkvdrama.git
// is the reference RE, ported verbatim to src/nuvio/mkvdrama.cjs — read that
// file's header for the full chain + the egress-class measurement).
//
// DELIVERY SHAPE: direct pixeldrain file finals (pixeldrain.com/api/file/<id>)
// — buildStreamResults already routes pixeldrain DIRECT with NO Referer
// (direct-play CDN law, measured in the Task-209 family).
//
// ENRICHED METADATA (from the container's own fields + the block labels):
//   - quality: 2160p/4K ranked first when the release carries it, then
//     1440p/1080p/720p/480p — every tier the site lists, resolved in parallel
//     within the sweep deadline
//   - codec: HEVC (x265) default per the site's 1080p HEVC x265 release class,
//     x264 when the label says so
//   - sourceType: WebDL default (the site's DDL release class) / BluRay markers
//   - audioLabel: the site's Asian-drama release class (Korean/Chinese/Japanese
//     original audio + the origin country's language tag from the block label)
//   - fileSize: the container's own size field ("1.2GB") when present
//   - releaseName: the block label + container title passthrough (Task-505 law)
//
// SUBTITLES: the site's packs are MKV with embedded soft-sub tracks (the
// namesake); no external sub-file lane exists in the reference — external subs
// ride the addon's unified subtitle engine (the Task-644 worker verify
// protocol), embedded tracks ride inside the delivered MKV.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'mkvdrama.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod !== null && _scraperMod !== undefined) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[mkvdrama] failed to load scraper: ${e?.message || e}`); _scraperMod = null; }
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
  return m ? parseInt(m[1], 10) : undefined;
}

function detectCodec(label, height) {
  const s = String(label || '').toLowerCase();
  if (s.includes('x265') || s.includes('hevc') || s.includes('h.265')) return 'HEVC';
  if (s.includes('x264') || s.includes('h.264') || s.includes('avc')) return 'x264';
  return height >= 2160 ? 'HEVC' : 'x264';
}

function detectSourceType(label) {
  const s = String(label || '').toLowerCase();
  if (s.includes('bluray') || s.includes('blu-ray') || s.includes(' bd ')) return 'BluRay';
  if (s.includes('webrip')) return 'WebRip';
  if (s.includes('hdts') || s.includes('camrip')) return 'HDTS';
  if (s.includes('web-dl') || s.includes('webdl')) return 'WebDL';
  return 'WebDL';
}

// the site's origin-language marker: block labels like "Korean Drama",
// "Chinese Drama", container countries array, or the episode label itself
function detectOriginAudio(label, countries, genres) {
  const s = `${String(label || '')} ${(countries || []).join(' ')} ${(genres || []).join(' ')}`.toLowerCase();
  for (const [marker, name] of [
    ['korean', 'Korean'], ['k-drama', 'Korean'], ['chinese', 'Chinese'], ['c-drama', 'Chinese'],
    ['japanese', 'Japanese'], ['j-drama', 'Japanese'], ['thai', 'Thai'], ['turkish', 'Turkish'],
    ['indian', 'Hindi'], ['anime', 'Japanese'],
  ]) {
    if (s.includes(marker)) return name;
  }
  return '';
}

function detectFileSize(label) {
  const m = String(label || '').match(/\[?((?:\d+(?:\.\d+)?)\s*(?:gb|mb))\]?/i);
  return m ? m[1].replace(/\s+/g, '') : undefined;
}

export class MkvDrama extends Source {
  constructor(fetcher) {
    super();
    this.id = 'mkvdrama';
    this.label = 'MkvDrama';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.ko, CountryCode.en];
    this.tags = ['Direct', '1080p', 'Series', 'Subtitles', 'Drama'];
    this.baseUrl = 'https://mkvdrama.net';
    // CF-managed-challenge egress class (measured Task 646, both egresses):
    // never let the liveness gate mark the SOURCE dead for its hosts' gate —
    // the challenge is an egress verdict, not an upstream death.
    this.gatedHosts = ['mkvdrama.net', 'ouo.io', 'ouo.press', 'viewcrate.cc', 'pixeldrain.com'];
    // Task 648 registration-trap fix (measured latent): buildStreamResults
    // stamps meta.nuvioProvider on every mkvdrama card, but the id was in
    // NEITHER the NUVIO_ROUTED_SOURCE_IDS seed nor self-registered —
    // NuvioExtractor.supports() (NUVIO_SOURCE_IDS.has(meta.sourceId),
    // src/extractor/NuvioExtractor.js:77) would drop EVERY card at the
    // extractor stage once the egress challenge ever lifts. The Task-167
    // dexter/moviesblast class exactly; invisible until now only because
    // the challenge kept the source at honest-zero.
    this.usesNuvioExtractor = true;
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 32000))),
      ]);
    } catch (e) {
      console.error(`[mkvdrama] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) {
      // honest empty — the EGRESS_CHALLENGE class detail rides the module log
      try {
        const tail = (mod.getLog() || []).join(' | ');
        if (tail) console.log(`[mkvdrama] empty: ${tail.slice(0, 200)}`);
      } catch { }
      return [];
    }

    const enriched = streams.map((s) => {
      const label = s._label || '';
      const height = parseHeight(s.quality) || 1080;
      const codec = detectCodec(label, height);
      const sourceType = detectSourceType(label);
      const fileSize = detectFileSize(label);

      const displayTitle = `[MkvDrama ${height}p ${sourceType} ${codec}${height >= 2160 ? ' 4K' : ''} MKV]`;
      const origin = detectOriginAudio(label);
      const codes = [CountryCode.multi, ...(origin ? [{ Korean: CountryCode.ko, Chinese: CountryCode.zh, Japanese: CountryCode.ja, Thai: CountryCode.th, Turkish: CountryCode.tr, Hindi: CountryCode.hi }[origin] || CountryCode.en].filter(Boolean) : [CountryCode.ko]), CountryCode.en];

      return {
        url: s.url,
        quality: height + 'p',
        title: displayTitle,
        name: 'MkvDrama - ' + (s.quality || height + 'p') + (height >= 2160 ? ' 4K' : ''),
        size: fileSize,
        _countryCodes: codes,
        _originAudio: origin,
        _sourceType: sourceType,
        _codec: codec,
        _fileSize: fileSize,
        ...(label && { releaseName: label.slice(0, 200) }),
        _isAnime: false,
      };
    });

    // Dedupe by final URL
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
      const m = deduped.find((s) => s.url === (r.url && r.url.href));
      if (!m) continue;
      if (m._countryCodes) {
        r.meta.countryCodes = m._countryCodes;
        r.meta.staticAudioFace = true;
      }
      if (m._originAudio) r.meta.audioLabel = `${m._originAudio} + English`;
      if (m._sourceType) r.meta.sourceType = m._sourceType;
      if (m._codec) r.meta.codec = m._codec;
    }

    console.log(`[mkvdrama] ${results.length} card(s) (${mediaType})`);
    return results;
  }
}
