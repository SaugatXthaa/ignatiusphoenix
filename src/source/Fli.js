// src/source/Fli.js — Task 648
// fli.cx — the owner-provided multi-server HLS aggregator (upload fli.js ported
// verbatim to src/nuvio/fli.cjs — read that file's header for the full chain +
// the measured egress/transport table).
//
// DELIVERY SHAPE: raw master-variant HLS URLs + the site's header contract —
// buildStreamResults stamps nuvioReferer/nuvioOrigin/nuvioUserAgent and the
// NuvioExtractor routes the s.fli.cx tree through /proxy with whole-tree
// injection (measured working: real playlists + real WebVTT through prod
// /proxy; bare player fetches 403 the TLS-shaped gate).
//
// ENRICHED METADATA (the site's own declarations + the parsed ladder):
//   - quality: 2160p ranked first (measured Flicx/Vega/Sirius 4K servers),
//     then 1440p/1080p/720p — every tier the master lists, best variant per
//     (server, height) by BANDWIDTH, shipped for ALL servers (owner: "all
//     servers and providers")
//   - audioLabel: the site's roster is the content's original audio — the
//     multi country profile + English, per-card height passthrough
//   - subtitles: the site's own CDN — 696 movie / 615 TV tracks measured,
//     capped 2 per language (SDH preferred), pre-wrapped through /proxy
//   - anime: the SAME imdb route serves the anime grid (Frieren measured:
//     Beta/Vega/Sirius/Spica 1080p + ani.pm embed skipped — AniPm is its own
//     source) — sub/dub rides the content tracks; the unified engine layers
//     the rest
//
// TTL: s.fli.cx source tokens are EPHEMERAL (measured 404 on a minutes-old
// master) — resolve fresh per request, 3-minute entry ttl (the Task-65
// movielinkbd signed-URL law).

import { CountryCode } from '../types.js';
import { getTmdbId, getImdbIdFromTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { adapterGuardMs } from './SourceGuard.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROVIDER_PATH = path.join(__dirname, '..', 'nuvio', 'fli.cjs');
const require_ = createRequire(import.meta.url);

let _scraperMod = null;
function getScraperModule() {
  if (_scraperMod !== null && _scraperMod !== undefined) return _scraperMod;
  try { _scraperMod = require_(PROVIDER_PATH); }
  catch (e) { console.error(`[fli] failed to load scraper: ${e?.message || e}`); _scraperMod = null; }
  return _scraperMod;
}

export class Fli extends Source {
  constructor(fetcher) {
    super();
    this.id = 'fli';
    this.label = 'Fli';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.tags = ['Direct', '4K', '1080p', 'Series', 'Subtitles', 'Multi-Server'];
    this.baseUrl = 'https://fli.cx';
    // The TLS-shaped header gate on fli.cx/s.fli.cx is transport-verdict, not
    // upstream death — never let the liveness gate mark the source dead for
    // its hosts' gate (the Task-646 gatedHosts law).
    this.gatedHosts = ['fli.cx', 's.fli.cx'];
    // buildStreamResults stamps meta.nuvioProvider — self-register the id or
    // NuvioExtractor.supports() drops EVERY card (the Task-167 registration trap).
    this.usesNuvioExtractor = true;
    this.fetcher = fetcher;
    this.ttl = 3 * 60 * 1000; // ephemeral source tokens (Task-65 law)
  }

  async handleInternal(ctx, _type, id) {
    const mod = getScraperModule();
    if (!mod || typeof mod.getStreams !== 'function') return [];

    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const imdb = await getImdbIdFromTmdbId(this.fetcher, ctx, tmdbId);
    if (!imdb || !imdb.id) {
      console.log(`[fli] no imdb mapping for tmdb ${tmdbId && tmdbId.id}`);
      return [];
    }
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const mediaType = tmdbId.season ? 'tv' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        mod.getStreams(String(imdb.id), mediaType, imdb.season || null, imdb.episode || null, {
          hostUrl: ctx?.hostUrl ? ctx.hostUrl.href : '',
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 32000))), // Task 648 prod-verify fix: the cold anime walk (TMDB imdb map + 7 masters + subs) measured 25.7s — 28s raced it to a loss on the first request
      ]);
    } catch (e) {
      console.error(`[fli] error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) {
      // honest empty — the egress/gate class detail rides the module log
      try {
        const tail = (mod.getLog() || []).join(' | ');
        if (tail) console.log(`[fli] empty: ${tail.slice(0, 200)}`);
      } catch { }
      return [];
    }

    const enriched = streams.map((s) => ({
      url: s.url,
      quality: s.quality,
      title: `[Fli ${s._server} ${s.quality}]`,
      name: `Fli - ${s._server} - ${s.quality}`,
      // the site's header contract — buildStreamResults stamps nuvioReferer /
      // nuvioOrigin / nuvioUserAgent from it and NuvioExtractor wraps the
      // s.fli.cx tree through /proxy with whole-tree injection (the bare
      // player fetch 403s the TLS-shaped gate — measured Task 648)
      ...(s.headers ? { headers: s.headers } : {}),
      _countryCodes: [CountryCode.multi, CountryCode.en],
      ...(s.subtitles && s.subtitles.length ? { subtitles: s.subtitles } : {}),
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

    console.log(`[fli] ${results.length} card(s) (${mediaType}${tmdbId.season ? ` s${tmdbId.season}e${tmdbId.episode}` : ''})`);
    return results;
  }
}
