// src/extractor/DirectStream.js
// Passthrough extractor for direct playable CDN URLs.
//
// Some sources (CineWave's HdHub API, Fmovies) return direct playable URLs
// from CDN hosts that no other extractor claims. Without this extractor,
// those URLs are silently dropped by ExtractorRegistry (returns [] when
// no extractor matches and no meta.vidking is present).
//
// Hosts handled:
//   - streamx.me           (Fmovies direct MP4)
//   - thefmovies.sbs       (Fmovies direct video URLs)
//   - pixeldrain.dev       (CineWave HdHub — Pixeldrain CDN)
//   - *.r2.dev             (CineWave HdHub — Cloudflare R2)
//   - *.r2.cloudflarestorage.com (CineWave HdHub — Cloudflare R2)
//   - cdn.fsl-buckets.work (CineWave HdHub — FSL CDN)
//   - cdn.fukggl.buzz      (CineWave HdHub — CDN)
//
// All URLs are passed through as-is — no fetch needed, they play directly.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';

// Hosts that serve direct playable video files
const DIRECT_CDN_HOSTS = [
  'streamx.me',
  'thefmovies.sbs',
  'pixeldrain.dev',
  'pixeldrain.com',
  // Task 197: GameDrive pixeldrain bypass CDN (cdn.pixeldrain.eu.cc 302s to
  // rotating cdnNN.pixeldrain.eu.cc nodes). StreamResolver wraps pixeldrain
  // cards in /range-proxy before shipping; claiming the host here keeps any
  // UNwrapped bypass url playing direct instead of being silently dropped
  // by the registry.
  'cdn.pixeldrain.eu.cc',
  'cdn.fsl-buckets.work',
  'cdn.fukggl.buzz',
  // MovieBox — direct MP4 on hakunaymatata.com CDN (but often rate-limited
  // with 429 — needsProxy in StreamResolver routes these through /proxy)
  'bcdnxw2.hakunaymatata.com',
  'bcdnxw.hakunaymatata.com',
  // VidLink — direct MP4 on bcdn.hakunaymatata.com (plays without Referer)
  'bcdn.hakunaymatata.com',
  'hbcdn.hakunaymatata.com',
  // Generic file hosts (linksdrive-style direct download CDNs)
  'fastdl.zip',
  'vcloud.zip',
  'filebee.xyz',
  'vikingfile.com',
  // VegaCatering — file hosts from nexdrive
  'vcloud.fit',
  'new26.gdtot.dad',
  'gdtot.dad',
  // Task 140: Animo (4animo.xyz) /p?t= HLS token masters — Referer-gated
  // (per-embed page from meta.requestHeaders; curl+Referer measured 200).
  // MUST NOT go through /proxy: the forceHls HEAD+GET path TARPITS from
  // Render's egress (measured: no response >180s) while the same masters
  // fetch fine during source-side validation — §C#19 datacenter-hostile
  // class → passthrough + requestHeaders so the PLAYER's IP fetches the
  // whole HLS tree with its own proxyHeaders.
  'cdn.4animo.xyz',
  // Task 150: AniPm (ani.pm) — media.settlar.io signed HLS masters. CF UA-
  // gate: full browser UA required (bare/minimal UA → 403 CF html; Chrome
  // 120/125/131 → 200; NO Referer needed; master+variant+segment verified
  // from datacenter egress) → passthrough + meta.requestHeaders['User-Agent']
  // so the PLAYER fetches the whole HLS tree with behaviorHints.proxyHeaders.
  'media.settlar.io',
  // AniVault — AnimeHeaven direct MP4 (but returns Connection reset by peer
  // when Stremio's player accesses directly — needsProxy in StreamResolver
  // routes these through /proxy)
  'rt.animeheaven.me',
  'co.animeheaven.me',  // AniVault API returns co.animeheaven.me for some sources
  // Cinejoy — direct HLS from info.movieboxnoob.cc (no Referer needed)
  'info.movieboxnoob.cc',
  // NowHDTime — direct HLS API (nhdapi.com/api/hls?t=...)
  'nhdapi.com',
  // AnimeSuge/NikaStream — direct HLS from cdn.kryntal.top (needs Referer via proxyHeaders)
  'cdn.kryntal.top',
  // scraper.vidbolt.xyz — vidking-family m3u8 proxy host (cinebyrocks, its
  // former co-consumer, was removed by user request; host gate stays for the
  // kept dormant VidKing extractor path)
  'scraper.vidbolt.xyz',
  // VidHawk — direct HLS from edge.vidhawk.buzz (public CDN, no Referer needed)
  'edge.vidhawk.buzz',
  // AniPriv8 — handled by dedicated AniPriv8 extractor (needs proxy for m3u8 rewriting)
  // NOTE: googleusercontent.com hosts REMOVED from this list — they don't support
  // HTTP Range requests (Google returns 200 + full file, ignoring Range headers).
  // Without Range support, Stremio can't seek in the video. They're now handled
  // by the DirectStream extractor which routes them through /range-proxy for
  // Range translation (see extractInternal below).
  // MovieLinkBD (Task 58) — cdn.dramalinkbd.tv direct MKV (video/x-matroska,
  // accept-ranges: bytes verified 206 mid-file, CORS *). Native Range support
  // → passthrough as-is, NO range-proxy hop needed.
  'cdn.dramalinkbd.tv',
  // Task 182: the site's manifest now serves fsldownload.com/p/<token> URLs
  // (Cloudflare-fronted direct MKV — 206 video/x-matroska mid-file,
  // accept-ranges: bytes, CORS * measured live). Without this entry the
  // registry returned [] for EVERY movielinkbd card in merged rounds while
  // isolated /debug/source (which bypasses the registry) kept showing cards
  // — the merged-vs-isolated discrepancy reported this gap.
  'fsldownload.com',
  // Task 150: multishows — acek-cdn.com signed Earnvids HLS masters
  // (morencius.com player family). Validated 200 #EXTM3U from this egress
  // with the card's Referer; ship DIRECT + requestHeaders so the player
  // fetches the whole HLS tree with its own proxyHeaders (same measured
  // contract as cdn.4animo.xyz above).
  'acek-cdn.com',
  // AsianTV (asiantv1.lol) — drive.asiantv1.lol /img/<hash>/master.m3u8
  // direct HLS (measured: 200 UA-only, CORS *, no Referer gating; segments
  // on dianNN.sbs are real MPEG-TS, ffprobe-verified h264+aac). Open host —
  // passthrough untouched, the PLAYER fetches master→variant→segments
  // directly (no /proxy hop needed, no headers).
  'drive.asiantv1.lol',
  // Task 419: tenies.space — videodb.cloud embed finals. The file URLs ride
  // cdn3-videodb.online (measured serving direct MP4 bytes to the datacenter
  // egress, plain 206, no Referer). WITHOUT this row the tenies cards were
  // silently dropped by ExtractorRegistry (`if (!extractor) return []`) —
  // /debug/source/tenies showed 4 while the merged /stream shipped 0. The
  // host is the DASH-form domain cdn3-videodb.online (cdn3-videodb + TLD
  // online — no dot before 'videodb'), so a suffix row cannot match it; the
  // exact row is the claimant (a '.videodb.online' suffix row was also added
  // to DIRECT_CDN_SUFFIXES for any dotted sibling nodes).
  'cdn3-videodb.online',
];

// Google Drive hosts that DON'T support HTTP Range requests.
// Google's video-downloads.googleusercontent.com returns HTTP 200 with the
// FULL file regardless of any Range header — this breaks video seeking.
// Route these through /range-proxy for Range translation.
const NO_RANGE_HOSTS = [
  'video-downloads.googleusercontent.com',
  'lh3.googleusercontent.com',
];

// Host suffixes (for wildcard matching like *.r2.dev)
const DIRECT_CDN_SUFFIXES = [
  '.r2.dev',
  '.r2.cloudflarestorage.com',
  '.hakunaymatata.com',
  // Stellar.rip — Task 359: the CDN family ROTATED (proxy2.heistotron.uk is
  // gone; the live finals ride *.jordanblackwell.bid — proxy2./source. hosts)
  // and the gate is USER-AGENT based (desktop UA 403s, the MOBILE UA the
  // cards ship passes — measured A/B). Suffix row covers every subdomain.
  '.jordanblackwell.bid',
  // Task 150: multishows — Earnvids serves per-item subdomains
  // (e.g. yjrny6vwd3y1oxuh.acek-cdn.com) → suffix match required.
  '.acek-cdn.com',
  // Task 197: pixeldrain bypass nodes rotate under cdnNN.pixeldrain.eu.cc.
  '.pixeldrain.eu.cc',
  // Task 419: tenies.space — videodb.cloud embed finals. The file URLs ride
  // cdn3-videodb.online (measured serving direct MP4 bytes to the datacenter
  // egress, plain 206, no Referer); sibling cdnN- nodes exist in the family
  // → suffix row covers rotation. WITHOUT this row the tenies cards were
  // silently dropped by ExtractorRegistry (`if (!extractor) return []`) —
  // /debug/source/tenies showed 4 while the merged /stream shipped 0.
  '.videodb.online',
  // (The measured finals host cdn3-videodb.online is the DASH-form domain —
  // cdn3-videodb + TLD online, no dot before 'videodb' — so a suffix row
  // cannot match it; the exact row lives in DIRECT_CDN_HOSTS above.)
];

function isDirectCdnHost(hostname) {
  // Exact match
  if (DIRECT_CDN_HOSTS.includes(hostname)) return true;
  // Suffix match (for wildcard subdomains)
  for (const suffix of DIRECT_CDN_SUFFIXES) {
    if (hostname.endsWith(suffix)) return true;
  }
  return false;
}

// Check if host is a Google Drive CDN that doesn't support Range requests
function isNoRangeHost(hostname) {
  return NO_RANGE_HOSTS.includes(hostname) ||
         NO_RANGE_HOSTS.some(h => hostname.endsWith('.' + h));
}

// Task 213: per-host SERVER names for the formatter tokens. {stream.server} /
// {stream.indexer} render the extractor label on real cards — the old generic
// 'Direct' told the user nothing (their ask: show WHICH server — FSL /
// Pixeldrain / R2). Known CDN families get their real server name; unknown
// hosts keep the honest generic 'Direct'. Host-based only: seekGate / range
// routing logic is untouched (it matches on the URL, never on this label).
const DIRECT_SERVER_NAMES = [
  [/\.r2\.dev$/i, 'R2'],
  [/\.r2\.cloudflarestorage\.com$/i, 'R2'],
  [/^cdn\.fsl-buckets\.work$/i, 'FSL'],
  [/pixeldrain\.dev$/i, 'Pixeldrain'],
  [/^pixeldrain\.com$/i, 'Pixeldrain'],
  [/pixeldrain\.eu\.cc$/i, 'Pixeldrain'],
  // Task 419: tenies.space videodb.cloud finals
  [/videodb\.online$/i, 'VideoDB'],
];
function directServerLabel(hostname) {
  for (const [re, name] of DIRECT_SERVER_NAMES) if (re.test(hostname)) return name;
  return 'Direct';
}

function inferFormat(url) {
  const path = url.pathname.toLowerCase();
  if (path.endsWith('.m3u8') || path.includes('.m3u8')) return Format.hls;
  if (path.endsWith('.mp4') || path.endsWith('.mkv') || path.endsWith('.webm')) return Format.mp4;
  // Default: most direct CDN URLs are MP4/MKV
  return Format.mp4;
}

export class DirectStream extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'directstream';
    this.label = 'Direct';
    this.ttl = 3600000; // 1h
  }

  supports(_ctx, url) {
    // Claim both direct CDN hosts AND Google's Range-unsupported hosts
    return isDirectCdnHost(url.hostname) || isNoRangeHost(url.hostname);
  }

  async extractInternal(ctx, url, meta) {
    // Google Drive hosts (video-downloads.googleusercontent.com, lh3.googleusercontent.com)
    // don't support HTTP Range requests — Google returns 200 + full file regardless
    // of Range header. This breaks video seeking in Stremio.
    // Route through /range-proxy which does Range translation:
    //   1. Fetches full file from Google (stream)
    //   2. Slices the requested byte range
    //   3. Returns 206 + Content-Range + Accept-Ranges so Stremio can seek
    if (isNoRangeHost(url.hostname)) {
      const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', url.href);
      // Pass through requestHeaders (User-Agent, Referer) if set by source
      if (meta?.requestHeaders) {
        // The /range-proxy doesn't accept a referer param, but it sets a
        // browser UA automatically. requestHeaders are mainly for Referer
        // which Google URLs don't need.
      }
      return [{
        url: proxyUrl,
        format: inferFormat(url),
        label: directServerLabel(url.hostname), // Task 213: real server name, not the generic extractor label
        meta: { ...meta },
        // Pass through requestHeaders from source → StreamResolver sets proxyHeaders
        ...(meta?.requestHeaders && { requestHeaders: meta.requestHeaders }),
      }];
    }

    // Return direct URL — these CDNs support direct access with Range headers.
    // Proxying causes "network connection was lost" on large file downloads
    // because Render kills long-running proxy connections.
    return [{
      url,
      format: inferFormat(url),
      label: directServerLabel(url.hostname), // Task 213: real server name, not the generic extractor label
      meta: { ...meta },
      // Pass through requestHeaders from source → StreamResolver sets proxyHeaders
      ...(meta?.requestHeaders && { requestHeaders: meta.requestHeaders }),
    }];
  }
}
