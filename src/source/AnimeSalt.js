// src/source/AnimeSalt.js
// animesalt.cx — anime/toon movies + series via the Torofilm player stack
// (Task 446, user: "add this new source … return direct playable streams upto
// 4k if available with enriched metadata with subtitles and multiple audio
// languages … Only add if it works … verify in production as well").
//
// Upstream verified LIVE before the code landed (sandbox, plain curl AND
// got-scraping — full evidence trail in src/nuvio/animesalt.cjs + specs/446):
//   - WP search /?s= → /movies/<slug>/ + /series/<slug>/ candidates
//   - series episodes via page links + torofilm season ajax + constructed
//     /episode/<slug>-<S>x<E>/ fallback (TMDB-style numbering measured)
//   - ravok.buzz chain: embed (session cookie) → getVideo POST (XHR header)
//     → signed master.m3u8 with a MULTI-AUDIO group (up to 5 languages:
//     Japanese/English/Telugu/Tamil/Hindi measured) + 240p→1080p ladder
//   - signed URL plays bare (no cookie/referer measured); final URL resolved
//     fresh per stream request (90s dedupe cache — never a stale window)
//   - caption SRTs from the embed's playerjsSubtitle (as-cdn27.top .jpg
//     cloaking measured: content is SRT) ride the card as subtitles
//   - abyssplayer embeds listed by the site measure DEAD upstream (GCS
//     "billing account disabled", IP-independent) → skipped honestly per
//     "only add if it works" — never shipped as dead cards.
//
// Card contract: ONE stream per title/episode (the adaptive master carries
// every quality + audio language; players expose the audio selector), quality
// label from the master ladder max, audioTracks = the EXT-X-MEDIA languages.

import { CountryCode } from '../types.js';
import { getTmdbId, getTmdbNameAndYear, TmdbId } from '../utils/index.js';
import { Source } from './Source.js';
import { buildStreamResults } from './nuvioHelpers.js';
import { createRequire } from 'module';
import { adapterGuardMs } from './SourceGuard.js';

const require_ = createRequire(import.meta.url);
let _provider = null;
function getProvider() {
  if (_provider) return _provider;
  try { _provider = require_('../nuvio/animesalt.cjs'); }
  catch (e) {
    console.error(`[animesalt] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

const ANIMESALT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class AnimeSalt extends Source {
  constructor(fetcher) {
    super();
    this.id = 'animesalt';
    this.label = 'AnimeSalt';
    this.contentTypes = ['movie', 'series'];
    // Multi-audio Hindi/Tamil/Telugu dubs + Japanese/English originals
    // (measured EXT-X-MEDIA groups).
    this.countryCodes = [CountryCode.multi, CountryCode.hi, CountryCode.en, CountryCode.ja, CountryCode.ta, CountryCode.te];
    this.baseUrl = 'https://animesalt.cx';
    this.fetcher = fetcher;
    // Page mapping caches 30min provider-side; the SIGNED final URL is
    // resolved fresh per request (90s dedupe) — this TTL only bounds the
    // stream-result rebuild, not the signature lifetime.
    this.ttl = 5 * 60 * 1000;
    // Task 110 capability auto-registration: the signed master.m3u8 is
    // USER-AGENT gated upstream (measured: no-UA / ffmpeg UA → 403, Chrome /
    // Stremio UA → 200 — the child /hls/<token> playlists + segments are NOT
    // gated), so the card rides NuvioExtractor's referer+hls → /proxy route:
    // Render fetches the MASTER with its Chrome UA (always passes) and
    // rewrites the child URLs — children play direct from the client (no UA
    // needed, measured bare 200), so segment bandwidth never touches the
    // 0.1-CPU Render loop.
    this.usesNuvioExtractor = true;
    this.tags = ['Anime', 'Multi-Audio', 'Hindi', '1080p'];
  }

  async handleInternal(ctx, _type, id) {
    const tmdbId = await getTmdbId(this.fetcher, ctx, id);
    const [name, year] = await getTmdbNameAndYear(this.fetcher, ctx, tmdbId);
    const title = name + (tmdbId.season ? ` ${TmdbId.formatSeasonAndEpisode(tmdbId)}` : ` (${year})`);

    const provider = getProvider();
    if (!provider || typeof provider.getStreams !== 'function') return [];

    const mediaType = tmdbId.season ? 'series' : 'movie';
    let streams;
    try {
      streams = await Promise.race([
        provider.getStreams({
          tmdbId: String(tmdbId.id),
          mediaType,
          season: tmdbId.season || undefined,
          episode: tmdbId.episode || undefined,
          title: name,
          year,
        }),
        new Promise((r) => setTimeout(() => r(null), adapterGuardMs(ctx, 20000))),
      ]);
    } catch (e) {
      console.error(`[animesalt] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    // Megaplay rows (Task 447, owner: "make it return all servers and
    // providers"): emitted RAW like the Anikoto source does — {url, meta}
    // rows the registry resolves through its own Megaplay extractor
    // (NuvioExtractor bounces embed pages to it by URL shape). Measured on
    // recent One Piece episodes the page carries megaplay ALONGSIDE ravok,
    // so the provider now emits both families; buildStreamResults is for
    // FINAL playable URLs, not embed pages.
    const megaplayRows = streams.filter((s) => typeof s._label === 'string' && s._label.startsWith('Megaplay'));
    const ravokStreams = streams.filter((s) => !(typeof s._label === 'string' && s._label.startsWith('Megaplay')));

    const results = [];

    if (ravokStreams.length) {
      const enrichedStreams = ravokStreams.map((s) => {
        const audio = Array.isArray(s.audioTracks) ? s.audioTracks : [];
        const audioLabel = audio.length ? audio.slice(0, 3).join('-') + (audio.length > 3 ? `+${audio.length - 3}` : '') : '';
        const q = s.quality || 'Auto';
        return {
          url: s.url,
          quality: q,
          title: `[AnimeSalt] ${q} Multi-Audio${audioLabel ? ` (${audioLabel})` : ''}`,
          name: 'AnimeSalt',
          // Referer + browser UA → NuvioExtractor routes the HLS card through
          // /proxy (server-side master fetch passes the UA gate; the UA gate
          // measured above makes direct shipping player-ua-dependent).
          headers: { 'User-Agent': ANIMESALT_UA, 'Referer': 'https://animesalt.cx/' },
          audioTracks: audio.length ? audio : undefined,
          subtitles: s.subtitles,
          _audioLang: audioLabel,
        };
      });

      const built = buildStreamResults({
        streams: enrichedStreams,
        title,
        sourceId: this.id,
        sourceLabel: this.label,
        countryCodes: this.countryCodes,
        // Task 498: profile face (not per-title measured) — §10 replaces extras with real release-text tokens
        staticCountryCodes: true,
        ctx,
      });

      for (const r of built) {
        const matched = enrichedStreams.find((s) => s.url === r.url?.href);
        if (matched?._audioLang) r.meta.audioLang = matched._audioLang;
      }
      results.push(...built);
    }

    for (const e of megaplayRows) {
      const isDub = /\/dub$/.test(String(e.url));
      results.push({
        url: new URL(e.url),
        meta: {
          countryCodes: isDub ? [CountryCode.multi, CountryCode.en] : [CountryCode.multi, CountryCode.ja],
          title: `${title} (AnimeSalt ${isDub ? 'Dub' : 'Sub'})`,
          sourceId: this.id,
          sourceLabel: this.label,
        },
      });
    }

    console.log(`[animesalt] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
