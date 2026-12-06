// src/source/Movies4U.js
// movies4u.gp — the WordPress dual-audio download site (movies / web series /
// TV shows / Hindi-dubbed anime / multi-country dramas), prints up to 2160p.
// Task 595 (see src/nuvio/movies4u.cjs for the full measured evidence log).
//
// CARD FLOW (measured end-to-end before any code):
//   • fastdl.beer "G-Direct [Instant]" rows resolve SERVER-SIDE in the
//     scraper to video-downloads.googleusercontent.com directs (the Task-210
//     family contract) → direct-play cards via the /range-proxy family.
//   • hubcloud.mov/drive/<id> rows ship as hub PAGE cards resolved at play
//     time by HubExtractor → HubCloud (PROVEN with the addon's own extractor
//     on the live pages: FSLv2 R2 + FSL R2-signed + PixelDrain rows; the R2
//     file measured Range 206 with real EBML/matroska bytes). They ride the
//     same downstream flow as katdrama/moviesdrivev2 (the Task-167
//     registration-trap class — the id is re-registered in
//     NUVIO_ROUTED_SOURCE_IDS).
//   • pixeldrain finals (vegadrive 2-hop chain) ship direct (Range-capable).
//   • vcloud/filebee (CF managed challenge, measured 403) and DropGalaxy
//     never ship — zero playable URLs beats a dead card (Task-143 law).
//
// METADATA (owner law: "correct enriched metadata … don't hardcode"): every
// field parses from the site's own text (mdrive page title + section
// heading): height/size/codec/bitDepth/sourceType/languages/subMarker. The
// raw release line rides meta.releaseName so §8c/§10/§12 (release-text tag
// engine, language codes, PTT gap-fill) parse it exactly like every other
// releaseName-carrying source (Task 505 law). Unknown fields stay out —
// nothing is invented.

import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import bytes from 'bytes';
import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults, parseSize, withRetryOnEmpty } from './nuvioHelpers.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'movies4u.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[movies4u] failed to load scraper: ${e?.message || e}`); }
  return _scraperMod;
}

// The site's own language tokens → our country codes (measured conventions:
// {Hindi-English} dual audio, Multi-Audio regional stacks, K-drama Korean,
// anime Japanese-with-subs).
const LANG_CODE_MAP = {
  hi: CountryCode.hi, en: CountryCode.en, ta: CountryCode.ta, te: CountryCode.te,
  ml: CountryCode.ml, kn: CountryCode.kn, pa: CountryCode.pa, mr: CountryCode.mr,
  gu: CountryCode.gu, ko: CountryCode.ko, ja: CountryCode.ja, zh: CountryCode.zh,
  es: CountryCode.es, fr: CountryCode.fr, de: CountryCode.de, ar: CountryCode.ar,
  tr: CountryCode.tr, th: CountryCode.th, id: CountryCode.id,
  // (bn/ur/ne have no CountryCode member — the enum stays untouched; those
  // releases ride the release-text §10 language parser instead.)
  multi: CountryCode.multi,
};

function mapLangCodes(codes) {
  const out = [];
  for (const c of codes || []) {
    const cc = LANG_CODE_MAP[String(c).toLowerCase()];
    if (cc && !out.includes(cc)) out.push(cc);
  }
  return out;
}

export class Movies4U extends Source {
  constructor(fetcher) {
    super();
    this.id = 'movies4u';
    this.label = 'Movies4u'; // domain-free display label (Task 575 law)
    this.contentTypes = ['movie', 'series'];
    // Site profile: the catalog is dual-audio Hindi-English + Multi-Audio
    // regional + dubbed K-drama/anime. Per-card codes ride the release text
    // via §10 when the card carries releaseName; this default backs cards
    // that somehow bypass enrichment.
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en];
    // Task 661 (2026-12-07): .vet 301s → movies4u.fly; tracker's .garden is a
    // stale mirror (wp-json returns unrelated posts, no mdrive links). .fly
    // measured live: wp-json search + mdrive-shaped posts (sandbox-verified).
    this.baseUrl = 'https://movies4u.fly';
    this.fetcher = fetcher;
    this.ttl = 10 * 60 * 1000;
    // The lane ships hub PAGE cards (hubcloud.mov) resolved at play time by
    // HubExtractor — exactly the katdrama/moviesdrivev2 flow. Without the
    // NUVIO_ROUTED_SOURCE_IDS registration (re-added Task 595) those cards
    // are silently dropped in the extractor stage (the documented Task-167
    // registration trap).
    this.usesNuvioExtractor = true;
    // Site profile tags (matches the addonConfig SOURCE_TAGS row).
    this.tags = ['4K', '1080p', 'Hindi', 'Dual Audio', 'Direct', 'Drama', 'Anime'];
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
      streams = await withRetryOnEmpty(
        () => mod.getStreams(String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, { title: name || '' }),
        { maxTotalMs: 22000, tag: 'movies4u' },
      );
    } catch (e) {
      console.error(`[movies4u] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Real values only — unknown fields stay out of the title so enrichMeta
    // can't adopt fabricated specs as truth (Task 39 law).
    const isGDrive = (u) => (u || '').includes('googleusercontent.com');
    const enrichedStreams = streams.map((s) => {
      const height = s.height || (String(s.quality || '').match(/(\d{3,4})/) ? parseInt(String(s.quality).match(/(\d{3,4})/)[1], 10) : null);
      const isHls = (s.url || '').includes('.m3u8');
      const specParts = [];
      if (height) specParts.push(`${height}p`);
      if (s.sourceType) specParts.push(s.sourceType);
      if (s.codec) specParts.push(s.codec);
      if (s.bitDepth) specParts.push(s.bitDepth);
      if (s.subMarker) specParts.push(s.subMarker);
      const spec = specParts.length > 0 ? `[Movies4u ${specParts.join(' ')}]` : '[Movies4u]';
      const fileSize = parseSize(s.size);
      const perCardLangs = mapLangCodes(s.languages);
      return {
        url: s.url,
        quality: height ? `${height}p` : (s.quality || undefined),
        title: spec,
        name: 'Movies4u - ' + (s.label || s.family || (height ? `${height}p` : 'Download')),
        size: fileSize ? bytes(fileSize) : undefined,
        headers: isGDrive(s.url) ? { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } : undefined,
        countryCodes: perCardLangs.length ? perCardLangs : undefined,
        // internal passthrough for the meta post-pass
        _fileSize: fileSize,
        _sourceType: s.sourceType || undefined,
        _codec: s.codec || undefined,
        _bitDepth: s.bitDepth || undefined,
        _releaseName: s.releaseName || undefined,
        _subMarker: s.subMarker || undefined,
        _season: s.season || undefined,
        _episode: s.episode || undefined,
        _isHls: isHls,
      };
    });

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      // Task 498: profile face (per-card codes ride the release text via §10)
      staticCountryCodes: true,
      ctx,
    });

    // Attach the scraper's REAL fields to meta (HDHub4uV2 pattern): spec line,
    // size line, release-name channel (§8c/§10/§12 parse it), season/episode.
    for (const r of results) {
      const matched = enrichedStreams.find((s) => s.url === r.url.href);
      if (!matched) continue;
      if (matched._sourceType) r.meta.sourceType = matched._sourceType;
      if (matched._codec) r.meta.codec = matched._codec;
      if (matched._bitDepth) r.meta.bitDepth = matched._bitDepth;
      if (matched._fileSize) r.meta.bytes = matched._fileSize;
      if (matched._releaseName) r.meta.releaseName = matched._releaseName;
      if (matched._subMarker) r.meta.subMarker = matched._subMarker;
      if (matched._season) r.meta.season = matched._season;
      if (matched._episode) r.meta.episode = matched._episode;
    }

    return results;
  }
}
