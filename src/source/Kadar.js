// src/source/Kadar.js — kadar.lol / anigato.lol anime engine (Task 616).
//
// The owner named https://kadar.lol/ as the new source. Measured (see
// src/nuvio/kadar.cjs header for the full evidence log): kadar.lol is the
// catalog layer; its episode pages embed the anigato.lol player whose
// /api/watch/<anilistId>/<sub|dub>/<ep> engine carries the servers, the
// HLS masters (Referer-gated to anigato.lol), and up to 22 subtitle
// languages per lane. This wrapper rides that engine:
//   - AniList mapping: atlantic's exported resolveAnilistForTmdb (cached,
//     exact-match, fail-open when the Render AniList gate is blocked — the
//     Task-495 instrument tracks the gate). SEASON-1 SCOPE (the helper's own
//     law): S2+ honest zero, documented — a season entry with no measured
//     AniList season mapping must never resolve to another season's
//     episode numbering.
//   - drift guard (the atlantic law): a TMDB episode beyond the AniList run
//     length is the sequel-mismatch class — skip, never guess.
//   - every master is validated server-side at resolve time (the adapter's
//     bounded read — SELFP1-blob servers drop, the Task-143 law) and the
//     ladder's real RESOLUTION/BANDWIDTH pre-stamps height + bandwidth.
//   - cards ride the NuvioExtractor referer+hls law (/proxy whole-tree with
//     the anigato referer injected — measured 403 for both no-referer and
//     kadar-referer masters, 200 with the anigato referer).
//   - subtitles pre-wrap through /subfix with the referer baked in (the
//     CineLite law): the /api/sub.vtt endpoint is referer-gated too and
//     players cannot send headers.
//   - no hard-dub class is fabricated: upstream's audio=hard/raw/cc lanes
//     measured as IDENTICAL byte-level aliases of sub — only sub + dub ship.

import { CountryCode, Format } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);

let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/kadar.cjs'); }
  catch (e) {
    console.error(`[kadar] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

let _atl = null;
function getAtlantic() {
  if (_atl) return _atl;
  try { _atl = require_('../nuvio/atlantic.cjs'); }
  catch (e) {
    console.error(`[kadar] failed to load atlantic helpers: ${e?.message || e}`);
    return null;
  }
  return _atl;
}

// The whole resolve is bounded by the adapter's own deadlines (2 watch legs +
// bounded master validation) — this outer guard mirrors Vivarium's shape.
const HANDLE_GUARD_MS = 30000;

export class Kadar extends Source {
  constructor(fetcher) {
    super();
    this.id = 'kadar';
    this.label = 'Kadar';
    this.contentTypes = ['series'];
    this.countryCodes = [CountryCode.multi];
    this.baseUrl = 'https://kadar.lol';
    this.usesNuvioExtractor = true;
    this.tags = ['HLS', '1080p', 'Subtitles', 'Dub', 'Anime', 'Fast'];
    this.fetcher = fetcher;
    // Master tokens (?w=..&t=..&v=..) are minted per watch session; their
    // real lifetime is unmeasured-but-longer (byte-identical across minutes
    // of repeated calls measured). 45 minutes keeps every shipped master
    // conservatively inside the window; empty results are never cached by
    // the base.
    this.ttl = 45 * 60 * 1000;
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    // SEASON-1 SCOPE: the atlantic AniList helper maps first-season entries
    // only (its own measured law). S2+ resolves to no AniList media here and
    // returns an honest zero rather than another season's episode numbers.
    if (tmdbId.season && tmdbId.season !== 1) {
      return [];
    }
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const provider = getProvider();
    const atl = getAtlantic();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    // AniList mapping (the anime lanes' fail-open dependency — when the
    // Render gate is blocked this returns null and the source honestly
    // resolves nothing this round).
    let anilist = null;
    if (atl && typeof atl.resolveAnilistForTmdb === 'function') {
      try {
        anilist = await atl.resolveAnilistForTmdb(
          String(tmdbId.id), 'tv', tmdbId.season || 1,
          { title: name, year: year ? String(year) : '' },
          this.fetcher, ctx,
        );
      } catch (e) {
        console.log(`[kadar] anilist mapping failed (${e?.message || e}) — honest zero`);
      }
    }
    if (!anilist || !anilist.id) return [];
    const ep = Math.max(1, parseInt(tmdbId.episode, 10) || 1);
    if (anilist.episodes && ep > anilist.episodes) {
      console.log(`[kadar] ep${ep} > anilist run ${anilist.episodes} — skipping (drift guard)`);
      return [];
    }

    let lanes;
    try {
      lanes = await Promise.race([
        provider.getStreams(String(anilist.id), ep),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, HANDLE_GUARD_MS))),
      ]);
    } catch (e) {
      console.error(`[kadar] resolve error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(lanes) || lanes.length === 0) return [];

    const hostUrl = ctx && ctx.hostUrl ? new URL(ctx.hostUrl) : null;
    const results = [];
    const seenUrls = new Set();
    for (const lane of lanes) {
      if (!lane || !lane.url || !/^https?:$/.test(lane.url.protocol)) continue;
      if (seenUrls.has(lane.url.href)) continue;
      seenUrls.add(lane.url.href);

      const isDub = lane.audio === 'dub';
      const flags = [];
      flags.push(isDub ? 'Dub' : 'Sub');
      if (lane.serverName) flags.push(lane.serverName);

      const meta = {
        // Audio honesty: sub lanes carry the original Japanese track (what
        // "sub" means here); dub lanes' actual dub language is unlabeled
        // upstream (anigato exposes no dub-language field) — [multi] only,
        // never a guessed country.
        countryCodes: isDub ? [CountryCode.multi] : [CountryCode.multi, CountryCode.ja],
        title: `${title} · ${this.label}${flags.length ? ` · ${flags.join(' · ')}` : ''}`,
        sourceId: this.id,
        sourceLabel: this.label,
        nuvioProvider: true,
        // /api watch masters REQUIRE Referer https://anigato.lol/ (measured
        // 403 without and with the kadar referer); forceHls lets the proxy
        // HEAD-detect the manifest and whole-tree rewrite its children.
        nuvioReferer: provider.PLAY_REFERER,
        nuvioForceHls: true,
        // Real ladder values harvested from the same bounded validation read
        // (never guessed); the Task-137 meta probe fills anything still
        // missing (fill-only).
        ...(lane.height ? { height: lane.height } : {}),
        ...(lane.bandwidth ? { bandwidth: lane.bandwidth } : {}),
        // Soft-subs: every track pre-wraps through /subfix with the anigato
        // referer (the endpoint is referer-gated; players cannot send
        // headers — the CineLite law).
        ...(Array.isArray(lane.subs) && lane.subs.length && hostUrl ? {
          subtitles: lane.subs.slice(0, 48).map((s) => {
            let url = s.url;
            try {
              const sf = new URL('/subfix', hostUrl);
              sf.searchParams.set('url', s.url);
              sf.searchParams.set('referer', provider.PLAY_REFERER);
              url = sf.href;
            } catch { url = s.url; }
            return { url, lang: s.lang, label: s.label };
          }),
        } : {}),
      };
      results.push({ url: lane.url, format: Format.hls, meta });
    }

    console.log(`[kadar] ${results.length} playable stream(s) for ${title} (anilist ${anilist.id} E${ep})`);
    return results;
  }
}
