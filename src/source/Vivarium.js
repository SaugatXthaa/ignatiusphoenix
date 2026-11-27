// src/source/Vivarium.js — vivarium.st signed multi-provider aggregator (Task 614).
//
// MEASURED before a line moved (see src/nuvio/vivarium.cjs header for the full
// evidence log): discovery = HMAC-signed SSE /api/es (first wave <1s), the
// whole dub roster rides ONE '&dubs=1&al=hi' leg, playback = /api/c HLS master
// that REQUIRES Referer https://vivarium.st/ (children + segments headerless),
// subtitles = headerless WebVTT sidecars, quality = 4K Hemera HDR-HEVC + Hermes
// 2160p ladders measured on 5 titles. Cards ride the NuvioExtractor referer+hls
// law (/proxy whole-tree, referer injected on the master and its rewritten
// children); the Task-137 meta probe reads the master's BANDWIDTH/RESOLUTION
// through /proxy and fills the real height + bitrate lines (16.2 Mbps measured
// on the 4K master).

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);

let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/vivarium.cjs'); }
  catch (e) {
    console.error(`[vivarium] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

// Task 616: every language the roster can name gets its honest flag (the
// LANG_NAMES table in the adapter covers 36 codes; this map mirrors every
// code that has a CountryCode member — unknown codes degrade to the [multi]
// face, never a guessed flag).
const COUNTRY_BY_LANG = {
  en: CountryCode.en, hi: CountryCode.hi, ta: CountryCode.ta, te: CountryCode.te,
  kn: CountryCode.kn, fr: CountryCode.fr, de: CountryCode.de, es: CountryCode.es,
  ja: CountryCode.ja, ko: CountryCode.ko, zh: CountryCode.zh, ar: CountryCode.ar,
  tr: CountryCode.tr, ru: CountryCode.ru, pl: CountryCode.pl, nl: CountryCode.nl,
  pt: CountryCode.pt, it: CountryCode.it, ro: CountryCode.ro, bg: CountryCode.bg,
  hr: CountryCode.hr, cs: CountryCode.cs, el: CountryCode.el, he: CountryCode.he,
  hu: CountryCode.hu, sk: CountryCode.sk, uk: CountryCode.uk, vi: CountryCode.vi,
  th: CountryCode.th,
};

// The whole resolve is bounded by the provider's own deadlines (12s base + 6s
// dub legs measured 0.9-1.5s typical) — this outer guard only covers the
// TMDB-name lookups + mapping, same shape as AniVibe's 30s race.
const HANDLE_GUARD_MS = 30000;

export class Vivarium extends Source {
  constructor(fetcher) {
    super();
    this.id = 'vivarium';
    this.label = 'Vivarium';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://vivarium.st';
    this.usesNuvioExtractor = true; // cards route through NuvioExtractor
    this.tags = ['HLS', '4K', '1080p', 'Subtitles', 'Dub', 'Anime', 'Fast'];
    this.fetcher = fetcher;
    // /api/c tokens are minted per discovery session — a 5-minute result TTL
    // keeps every returned master inside its measured playability window
    // (AniVibe-class nuvio ttl; empty results are never cached by the base).
    this.ttl = 5 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const provider = getProvider();
    if (!provider || typeof provider.resolveCandidates !== 'function') return [];

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let candidates;
    try {
      candidates = await Promise.race([
        provider.resolveCandidates(String(tmdbId.id), mediaType, tmdbId.season || undefined, tmdbId.episode || undefined),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, HANDLE_GUARD_MS))),
      ]);
    } catch (e) {
      console.error(`[vivarium] resolve error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(candidates) || candidates.length === 0) return [];

    const results = [];
    const seenUrls = new Set();
    for (const c of candidates) {
      if (!c || typeof c.url !== 'string' || !c.url.startsWith('http')) continue;
      let parsed;
      try { parsed = new URL(c.url); } catch { continue; }
      if (seenUrls.has(parsed.href)) continue;
      seenUrls.add(parsed.href);

      const isDub = c.dub === true;
      const dubLang = isDub ? String(c.lang || 'en') : '';
      const height = provider.heightFromQuality(c.quality);
      const flags = [];
      if (isDub) flags.push(`${provider.langName(dubLang)} Dub`);
      else if (/auto/i.test(c.quality)) flags.push('Multi-quality');
      else flags.push(String(c.quality || '').toUpperCase());
      if (c.hdr) flags.push('HDR');
      if (c.hevc) flags.push('HEVC');
      if (c.pinned) flags.push('Pinned');

      const meta = {
        countryCodes: isDub && COUNTRY_BY_LANG[dubLang]
          ? [CountryCode.multi, COUNTRY_BY_LANG[dubLang]]
          : [CountryCode.multi],
        title: `${title} · ${c.provider || 'Vivarium'}${flags.length ? ` · ${flags.join(' · ')}` : ''}`,
        sourceId: this.id,
        sourceLabel: this.label,
        nuvioProvider: true,
        // /api/c requires Referer https://vivarium.st/ (measured 404 without);
        // the token path has no .m3u8 extension → forceHls lets the proxy
        // HEAD-detect the manifest and whole-tree rewrite its children.
        nuvioReferer: provider.PLAY_REFERER,
        nuvioForceHls: true,
        ...(height ? { height } : {}),
        // Soft-subs: absolute headerless WebVTT sidecars measured 200 text/vtt.
        ...(Array.isArray(c.inlineSubs) && c.inlineSubs.length ? {
          subtitles: c.inlineSubs
            .filter((s) => s && s.url && s.lang)
            .slice(0, 48)
            .map((s) => ({ url: s.url, label: s.label, lang: s.lang })),
        } : {}),
      };
      results.push({ url: parsed, format: Format.hls, meta });
    }

    console.log(`[vivarium] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
