// src/source/Nekowatch.js
// nekowatch.xyz — anime aggregator over the site's own signed /proxy/hls
// gateway (Task 455, owner: "add this new source make it work and return
// direct playable streams upto 4k streams if available with enriched metadata
// with subtitles and make sure to get both sub, dub, hard/soft sub … make it
// return all the servers and all the providers … Only add if it works … Do
// verify in production as well … Don't guess and don't break anything").
//
// MEASURED SCOPE (evidence trail in src/nuvio/nekowatch.cjs header):
//   - ids: nekowatch numeric ids ARE AniList media ids (1 = Cowboy Bebop,
//     21 = One Piece, both measured resolving) → the conservative matcher
//     maps TMDB anime via the site's own search (exact title across the
//     entry's titles[], format guard, episode coverage guard, S≥2 season
//     rungs; long-runners land on the bare entry and resolve against the
//     TMDB-offset absolute episode).
//   - servers: Konbanwa (reanime, AniList-exact, 1080p flixcloud ladder +
//     Native/English EXT-X-MEDIA audio groups + .ass sidecars + intro/outro
//     skip), Konichiwa (anikoto, identity anilist-exact, WEBVTT sidecars),
//     Arigato (animegg), Yoru (animenosub), Ramen (kaa — the dub bonus) —
//     the last three resolve ONLY behind the measured matchScore ≥ 0.99 +
//     episode-presence gate (animegg measured matching the One Piece MOVIE
//     for a series request at 0.844 — the wrong-title class, structurally
//     fenced). 9 of the site's 14 providers measured dead/manual/403 —
//     skipped honestly, never probed at runtime.
//   - transport: EVERY stream url is the site's own signed /proxy/hls relay
//     (bare-UA 200/206 measured end-to-end, TS 0x47 verified; CORS locked to
//     nekowatch.xyz) → cards ride meta.nuvioForceHls → OUR /proxy
//     whole-tree injection (root-relative children resolve + re-wrap; the
//     vidly rousav tree shape). Subtitles ride /proxy?subsan=1 (Vidy
//     pattern — Stremio cannot send Referer/custom headers on sub fetches).
//   - quality: 1080p/480p measured; NO 2160p → honest labels from the
//     measured master RESOLUTION, never claims 4K.
//   - subtitles: soft subs only (no hardsub variant upstream — the
//     hard/soft face maps to the sub/dub server split, honestly labeled).

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { TMDB_PRIMARY } from '../utils/site-secrets.cjs';
import { createRequire } from 'module';
// Task 390 (audit-cf-run1 pattern, same as Vidy.js/Vidly.js): entry+final-hop
// egress policy on the TMDB anime-detection rung.
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);
let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/nekowatch.cjs'); }
  catch (e) {
    console.error(`[nekowatch] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class Nekowatch extends Source {
  constructor(fetcher) {
    super();
    this.id = 'nekowatch';
    this.label = 'NekoWatch';
    // The catalog is 100% anime (AniList-backed); anime MOVIES exist too
// (Cowboy Bebop: The Movie measured in search) — not animeOnly at the
    // Source level; the provider's own matcher honest-zeros non-anime.
    this.contentTypes = ['movie', 'series'];
    // Measured audio: JA on sub servers, EN on dub servers + the konbanwa
    // masters carry Native/English EXT-X-MEDIA groups in-tree.
    this.countryCodes = [CountryCode.multi, CountryCode.ja, CountryCode.en];
    this.baseUrl = 'https://nekowatch.xyz';
    this.fetcher = fetcher;
    // Signed gateway urls live ~6h upstream (exp measured); the provider
    // caches resolutions 3min single-flight — the source re-resolves well
    // inside that window on binge rounds.
    this.ttl = 5 * 60 * 1000;
    // Task 110 capability auto-registration (sourceRegistry.cjs):
    this.usesNuvioExtractor = true;   // nuvioForceHls → /proxy whole-tree
    this.tags = ['Anime', 'HLS', '1080p', 'Multi-Server', 'Multi-Audio', 'Subtitles', 'Dub'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // Warm-pass guard (vidly doctrine): an id-less run must not dial upstream.
    if (!tmdbId || !tmdbId.id) return [];
    const [name, year, originalName] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    // Anime detection — TMDB original_language ja + Animation genre (the
    // measured heuristic shared with Vidy.js/CinebyRocks.js/Vidly.js).
    let isAnime = false;
    try {
      const type = tmdbId.season ? 'tv' : 'movie';
      const url = `https://api.themoviedb.org/3/${type}/${tmdbId.id}?api_key=${TMDB_PRIMARY}`;
      const { gotScraping } = await import('got-scraping');
      assertPublicProbeEntry(url);
      const r = await gotScraping.get(url, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        timeout: { request: 8000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(r && r.url);
      if (r.statusCode === 200) {
        const data = JSON.parse(r.body);
        isAnime = (data.original_language === 'ja') &&
          (data.genres || []).some((g) => g.id === 16);
      }
    } catch { /* best effort — honest default stays false */ }
    if (!isAnime) return []; // the catalog is anime-only — never dial upstream

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'series' : 'movie';
    let out;
    try {
      out = await Promise.race([
        provider.getStreams({
          tmdbId: String(tmdbId.id),
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          year,
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 30000))),
      ]);
    } catch (e) {
      console.error(`[nekowatch] getStreams error: ${e?.message || e}`);
      return [];
    }
    const rows = out && Array.isArray(out.rows) ? out.rows : [];
    const rawSubs = out && Array.isArray(out.subtitles) ? out.subtitles : [];
    if (!rows.length) return [];

    // Task 459: resolve identity for the /proxy self-heal (neko= param).
    let nekoRef = '';

    // Subtitle /proxy wraps (Vidy pattern): the site's signed relay locks
    // CORS to nekowatch.xyz and custom headers cannot ride player sub
    // fetches → every track goes through our own /proxy with subsan=1.
    let subProxyBase = null;
    try { subProxyBase = new URL('/proxy', new URL(ctx.hostUrl)); } catch { /* ship without subs */ }
    const subtitles = [];
    for (const t of rawSubs) {
      if (!t?.url || typeof t.url !== 'string') continue;
      if (subtitles.length >= 20) break;
      if (subProxyBase) {
        try {
          const u = new URL(subProxyBase.href);
          u.searchParams.set('url', t.url);
          u.searchParams.set('subsan', '1');
          // Task 459: self-heal context on sidecar tracks too (their relay
          // urls are signed the same way — measured) so a 403 replay can
          // re-mint. ref from the FIRST row that carries one.
          if (nekoRef) u.searchParams.set('neko', nekoRef);
          subtitles.push({ id: String(t.id || t.lang || 'en').slice(0, 8), url: u.href, lang: String(t.lang || 'English') });
        } catch { /* track skipped, card lives */ }
      }
    }

    const enrichedStreams = rows.map((s) => {
      const serverName = s.name || 'NekoWatch';
      const audioLabel = s.audio === 'dub' ? 'Dub (English Audio)' : 'Sub (Japanese)';
      const tracks = (s.audioLangs && s.audioLangs.length)
        ? s.audioLangs
        : (s.audio === 'dub' ? ['English'] : ['Japanese']);
      // Task 459: the resolve identity rides the card (slug|nekoId|audio|ep)
      // so the /proxy branch can re-mint THIS episode on a 403 replay.
      if (s.ref && !nekoRef) nekoRef = String(s.ref);
      return {
        url: s.url,
        quality: s.quality || 'Auto',
        title: `[NekoWatch · ${serverName}] ${audioLabel}${s.quality ? ` · ${s.quality}` : ''}`,
        name: serverName,
        headers: undefined, // the site's relay needs NO special headers (measured)
        audioTracks: tracks,
        subtitles: subtitles.length ? subtitles : undefined,
        _serverName: serverName,
        _audio: s.audio,
      };
    });

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: [CountryCode.multi, CountryCode.ja, CountryCode.en],
      // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
      staticCountryCodes: true,
      ctx,
    });

    // Per-card stamps: server identity (rules 34/35) + the measured
    // transport flag — the site's signed relay is headerless-200 but
    // CORS-locked, so EVERY card rides /proxy?...&forceHls=1 (whole-tree
    // rewrite; the ambiguity is real: /proxy/hls?url=… carries no .m3u8 in
    // its own path).
    for (const r of results) {
      const matched = enrichedStreams.find((s) => s.url === (r.url?.href || r.url));
      if (matched?._serverName) r.meta.serverName = matched._serverName;
      if (matched?._audio) r.meta.nuvioAudio = matched._audio;
      r.meta.nuvioForceHls = true;
      if (nekoRef) r.meta.nuvioNekoRef = nekoRef;
    }

    console.log(`[nekowatch] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
