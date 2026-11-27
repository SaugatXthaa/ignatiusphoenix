// src/source/Tenies.js
// tenies.space — onboarded Task 419 (2026-10-31, user: "Also add this source
// and make it work upto 4k... make sure to get all servers and provider from
// this source... only add if it works. Don't just guess only.")
//
// tenies.space is a TMDB-native Vercel SPA. Its own client bundle plays every
// title through exactly three embed servers; this source is server2
// (videodb.cloud — direct MP4 files on cdn3-videodb.online). server1 is
// vidy.st — already shipped as the 'vidy' source (Task 248). server3
// (allarknow.online) measured browser-attestation terminal (fingerprint-bound
// 'Borth' signature chain + WS guard; full reverse-engineering trail in
// src/nuvio/tenies.cjs and worklog Task 419).
//
// UPSTREAM VERIFIED LIVE BEFORE THE CODE LANDED (2026-10-31, datacenter
// sandbox):
//   - player.php HTML ships the full per-title file list inline
//   - splayer.php returns the whole season, one "file" per episode
//   - cdn3-videodb.online serves direct MP4 bytes (HTTP 206, no Referer)
//   - anime present (Attack on Titan S1E1 measured HD+SD)
//   - nonexistent ids → HTTP 404 + no file list (honest zero)
//   - NO real 4K files measured (the site's [4K] UI bucket lists the same
//     *_HD.mp4 URLs as its HD bucket) → this source never claims 4K; the
//     quality label comes from the filename marker, else the site bucket,
//     with 4K-bucket-alone mapped to HD by the measured rule. Real 4K on
//     this site family remains vidy's measured 2160p (miami/boise).
//   - the embed's "subtitle" field measured EMPTY on every title checked →
//     no subtitle tracks are claimed from this server.
//
// Direct MP4s need no Referer hop (verified) → cards ship a browser UA only;
// no /proxy routing (usesNuvioExtractor stays false).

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
  try { _provider = require_('../nuvio/tenies.cjs'); }
  catch (e) {
    console.error(`[tenies] failed to load provider: ${e?.message || e}`);
    return null;
  }
  return _provider;
}

const TENIES_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class Tenies extends Source {
  constructor(fetcher) {
    super();
    this.id = 'tenies';
    this.label = 'Tenies';
    this.contentTypes = ['movie', 'series'];
    this.countryCodes = [CountryCode.multi, CountryCode.en];
    this.baseUrl = 'https://tenies.space';
    this.fetcher = fetcher;
    // Direct files on a stable CDN — same TTL class as the R2/GDrive finals.
    this.ttl = 10 * 60 * 1000;
    // Task 110 capability auto-registration (sourceRegistry.cjs):
    this.usesNuvioExtractor = false; // direct MP4, no Referer-gated hosts (verified 206 plain)
    this.tags = ['1080p', 'Multi-Audio', 'Direct-File', 'Anime'];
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
      console.error(`[tenies] getStreams error: ${e?.message || e}`);
      return [];
    }
    if (!Array.isArray(streams) || streams.length === 0) return [];

    const enrichedStreams = streams.map((s) => {
      const q = s.quality || 'Auto';
      const audio = s.audioLang || '';
      return {
        url: s.url,
        quality: q,
        title: `[Tenies] ${q} WEB-DL${audio ? ` ${audio} Audio` : ''}`,
        name: 'Tenies',
        headers: { 'User-Agent': TENIES_UA },
        audioTracks: audio ? [audio] : undefined,
        _audioLang: audio,
      };
    });

    const results = buildStreamResults({
      streams: enrichedStreams,
      title,
      sourceId: this.id,
      sourceLabel: this.label,
      countryCodes: this.countryCodes,
      ctx,
    });

    for (const r of results) {
      const matched = enrichedStreams.find((s) => s.url === r.url?.href);
      if (matched?._audioLang) r.meta.audioLang = matched._audioLang;
    }

    console.log(`[tenies] ${results.length} playable stream(s) for ${title}`);
    return results;
  }
}
