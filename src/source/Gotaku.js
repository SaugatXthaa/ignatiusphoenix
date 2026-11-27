// src/source/Gotaku.js
// gotaku.to — anime movies + series via the gotakudl.top player stack
// (Task 448, owner: "add this new source make it work and return direct
// playable streams upto 4k streams if available with enriched metadata with
// subtitles and multiple audio languages, it has more than 4 audio languages,
// make it return all servers and providers … Only add if it works … Do verify
// in production as well").
//
// MEASURED SCOPE (full evidence trail in src/nuvio/gotaku.cjs header +
// scripts/task448_gotaku_*.mjs — nothing below is guessed):
//   - catalog: gotaku.to/api/v1 — plain-JSON search + detail, sealed
//     episodes/detail/embed (AES-256-GCM + HKDF "api-seal|v1", measured
//     in-page then reproduced offline byte-exact)
//   - servers per episode: hard_sub (Japanese audio, English subs burned
//     into the video) + dub (English audio). soft_sub exists as a flag but
//     measured FALSE on every probed episode — when upstream flips it, the
//     provider ships that server too (types ladder, honest).
//   - audio: ONE track per variant (no EXT-X-MEDIA groups measured) → the
//     ">4 audio languages" face belongs to animesalt's ravok chain; this
//     source honestly labels JA (H-Sub) / EN (Dub) instead.
//   - quality: 360/720/1080 ladders (BD rips). No 2160p measured anywhere →
//     the card label derives from the real ladder (4K would map honestly if
//     a master ever lists it) — this source never claims 4K.
//   - subtitles: hard_sub = burned-in (no sidecar files exist upstream to
//     relay); soft_sub rows will relay tracks if/when they appear.
//
// Delivery: every byte of the upstream tree is encrypted (AES-GCM playlists)
// or obfuscated (AES-CTR segment heads) for the site's own player — there is
// NO direct-playable URL to hand a Stremio client. The addon therefore
// serves the tree itself: rows here point at the site's EMBED page (the
// megaplay-row contract), GotakuExtractor claims them by URL shape and ships
// <hostUrl>/gotaku/hls/<signed payload>; the /gotaku routes (index.js)
// decrypt playlists, rewrite children onto /gotaku/seg, and de-obfuscate
// segment heads. Payloads are HMAC-signed server-side — the routes can never
// be minted into an open relay by a third party.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);
let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/gotaku.cjs'); }
  catch (e) {
    console.error(`[gotaku] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

const SERVER_LABEL = {
  hard_sub: 'H-Sub',
  soft_sub: 'Soft-Sub',
  dub: 'Dub',
};

export class Gotaku extends Source {
  constructor(fetcher) {
    super();
    this.id = 'gotaku';
    this.label = 'Gotaku';
    // Anime movies + series both measured live (JUJUTSU KAISEN 0 movie flow
    // resolved end-to-end through the same chain) — NOT animeOnly.
    this.contentTypes = ['movie', 'series'];
    // Measured server languages: JA audio on H-Sub (subs burned in), EN on Dub.
    this.countryCodes = [CountryCode.multi, CountryCode.ja, CountryCode.en];
    this.baseUrl = 'https://gotaku.to';
    this.fetcher = fetcher;
    // The embed-page row TTL: session context upstream lives ~157s, but rows
    // carry only episode+server ids — the extractor re-resolves fresh per
    // window, so 5min (animesalt parity) is safe.
    this.ttl = 5 * 60 * 1000;
    this.tags = ['Anime', 'HLS', '1080p'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'series' : 'movie';
    let rows;
    try {
      rows = await Promise.race([
        provider.getStreams({
          tmdbId: String(tmdbId.id),
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          year,
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 25000))),
      ]);
    } catch (e) {
      console.error(`[gotaku] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(rows) || rows.length === 0) return [];

    const results = [];
    for (const row of rows) {
      if (!row || !row.url || !row._gotakuEpId || !row._gotakuType) continue;
      const label = SERVER_LABEL[row._gotakuType] || row._gotakuType;
      const isDub = row._gotakuType === 'dub';
      results.push({
        url: new URL(row.url),
        meta: {
          countryCodes: isDub ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
          title: `${title} (Gotaku ${label}${row._quality ? ` ${row._quality}` : ''}${!isDub ? ', hardsub' : ''})`,
          sourceId: this.id,
          sourceLabel: this.label,
          // Extractor routing context (GotakuExtractor claims the embed URL
          // by shape; these carry the episode + server it must resolve).
          _gotakuEpId: row._gotakuEpId,
          _gotakuType: row._gotakuType,
          _quality: row._quality || null,
        },
      });
    }

    console.log(`[gotaku] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
