// src/source/Bingebang.js — Task 648
// bingebang.sx — the owner-provided ticket-gated player stack (upload
// Bingebang.js ported verbatim to src/nuvio/bingebang.cjs — read that file's
// header for the full chain + the byte-faithful crypto + the egress-class
// measurement).
//
// DELIVERY SHAPE: resolved player URLs + the site's header contract
// (Referer bingebang.sx) — buildStreamResults stamps nuvioReferer and the
// NuvioExtractor routes the gated tree through /proxy with whole-tree
// injection.
//
// ENRICHED METADATA: per-server labels + the site's declared quality tiers
// (2160p/4K first, then 1440p/1080p/720p), resolve-time subtitles shipped in
// ALL languages (the owner's all-languages law — the reference's Arabic-only
// filter deliberately dropped), audio profile multi+en.
//
// EGRESS CLASS: CF managed challenge measured on every transport from both
// egresses (the mkvdrama Task-646 IP-score terminal class) — the module
// detects the challenge honestly (EGRESS_CHALLENGE → [] — never dead cards),
// the BINGEBANG_PROXY | ALL_PROXY clean-egress unblock path is wired, and
// gatedHosts keeps the liveness gate off the source for its hosts' gate.
// The production got-scraping rung is measured via /debug/source/bingebang
// on the first prod verify.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'bingebang.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod !== null && _scraperMod !== undefined) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[bingebang] failed to load scraper: ${e?.message || e}`); _scraperMod = null; }
  return _scraperMod;
}

export class Bingebang extends Source {
  constructor(fetcher) {
    super();
    this.id = 'bingebang';
    this.label = 'Bingebang';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.tags = ['Direct', '4K', '1080p', 'Series', 'Subtitles', 'Multi-Server'];
    this.baseUrl = 'https://bingebang.sx';
    // CF managed-challenge egress class (measured Task 648, both egresses):
    // never let the liveness gate mark the SOURCE dead for its hosts' gate —
    // the challenge is an egress verdict, not an upstream death.
    this.gatedHosts = ['bingebang.sx'];
    // buildStreamResults stamps meta.nuvioProvider — self-register the id or
    // NuvioExtractor.supports() drops EVERY card (the Task-167 registration trap).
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
        mod.getStreams(String(name || ''), Number(year) || null, String(tmdbId.id), mediaType, tmdbId.season || null, tmdbId.episode || null, {
          hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 30000))),
      ]);
    } catch (e) {
      console.error(`[bingebang] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) {
      // honest empty — the EGRESS_CHALLENGE class detail rides the module log
      try {
        const tail = (mod.getLog() || []).join(' | ');
        if (tail) console.log(`[bingebang] empty: ${tail.slice(0, 200)}`);
      } catch { }
      return [];
    }

    const enriched = streams.map((s) => ({
      url: s.url,
      quality: s.quality,
      title: `[Bingebang ${s.quality}]`,
      name: `Bingebang - ${s.quality}`,
      // the site's header contract (Referer bingebang.sx) — nuvioReferer stamp
      // + NuvioExtractor /proxy whole-tree routing (Task-648)
      ...(s.headers ? { headers: s.headers } : {}),
      ...(s.subtitles && s.subtitles.length ? { subtitles: s.subtitles } : {}),
      _countryCodes: [CountryCode.multi, CountryCode.en],
      _isAnime: false,
    }));

    const results = buildStreamResults({
      streams: enriched,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    console.log(`[bingebang] ${results.length} card(s) (${mediaType}${tmdbId.season ? ` s${tmdbId.season}e${tmdbId.episode}` : ''})`);
    return results;
  }
}
