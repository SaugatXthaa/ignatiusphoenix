// src/extractor/NuvioExtractor.js
// Extractor for Nuvio provider streams (Cineby, DesiFlix, Goated, etc.)
//
// Each Nuvio source returns ORIGINAL stream URLs (not /proxy URLs) with meta
// containing:
//   - meta.sourceId       — the Nuvio source ID (cineby, desiflix, goated, etc.)
//   - meta.nuvioProvider  — true (marks this as a Nuvio stream)
//   - meta.nuvioReferer   — Referer to send (if any)
//   - meta.nuvioForceHls   — true if URL is ambiguous (use forceHls=1)
//
// This extractor matches by meta.nuvioProvider === true, and:
//   - HLS + Referer → /proxy with referer (proxy rewrites m3u8 URLs)
//   - Ambiguous URL + Referer → /proxy with forceHls=1 (proxy does HEAD check)
//   - MP4/MKV + Referer → direct URL with requestHeaders (proxyHeaders)
//   - No Referer → direct URL (DirectStream/ExternalUrl handles)
//
// This follows the same pattern as HiAnime/AnimeKai extractors which match
// by meta.sourceId and route through /proxy with the correct Referer.

import { Format } from '../types.js';
// Task 110: the per-source routing set moved to the shared sourceRegistry
// (single source of truth — sources register via their `usesNuvioExtractor`
// flag at boot). This import keeps the SAME seeded values, so behavior is
// byte-identical for existing sources; NEW sources with the flag now
// self-register instead of needing this file edited (the old silent-drop
// failure class when a source was added without touching this set is gone).
import registry from '../utils/sourceRegistry.cjs';
import { Extractor } from './Extractor.js';
import { HUB_HOST_PATTERN } from '../utils/index.js';

// Embed/player PAGE hosts (HTML SPA players — not media files). Nuvio sources
// that emit third-party embed fallbacks (StreamXTV: vidsrc-embed.ru /
// vidking.net / player.vidzee.wtf / player.videasy.net; anime: megaplay.buzz
// /stream sub-dub pages, vidnest.fun) must NOT ship those pages raw — a raw
// HTML page URL is a guaranteed "[mpv] unrecognized file format" card.
// Returning [] here (same pattern as the HUB_HOST block below) lets the
// registry's fallback chain hand the URL to the dedicated extractors
// (Megaplay, VidSrc, Vidzee, VidKing, EmbedResolver), which resolve the pages
// server-side into real HLS. Only NON-media URLs are bypassed: direct
// HLS/video files on these hosts keep their normal NuvioExtractor routing.
const EMBED_PAGE_HOST_PATTERN = /(^|\.)(vidsrc-embed\.ru|vidking\.net|vidzee\.wtf|videasy\.net|megaplay\.buzz|vidnest\.fun)$/i;

// Download-page hosts that a dedicated extractor resolves server-side.
// Task 41: hblinks.co/<archive> pages (emitted by hdhub4u_v2's greenmotors
// decode) shipped RAW as direct cards — the player fetched an HTML archive
// page and threw "[mpv] unrecognized file format" / 403s. Returning [] lets
// the registry fall through to the HBLinks extractor (supports /hblinks/),
// which parses the page's hubcloud/hubcdn/hubdrive links into real files.
// Task 51: TLD-agnostic — the host rotated hblinks.co → hblinks.lol (same
// page shape, same funnel); hardcoding the TLD re-created the poison class.
const DOWNLOAD_PAGE_HOST_PATTERN = /(^|\.)hblinks\.[a-z]{2,}$/i;

// Nuvio source IDs handled by this extractor — LIVE registry view (seeded
// with the pre-Task-110 list + extended at boot by source-declared flags).
const NUVIO_SOURCE_IDS = registry.NUVIO_ROUTED_SOURCE_IDS;

// Detect if URL is clearly HLS (m3u8 file or /playlist path)
function isHlsUrl(url) {
  const p = url.pathname.toLowerCase();
  return p.endsWith('.m3u8') || p.includes('.m3u8') || p.includes('/m3u8/') || p.includes('/playlist');
}

// Detect if URL is clearly a video file (MP4/MKV)
function isVideoFileUrl(url) {
  const p = url.pathname.toLowerCase();
  return p.endsWith('.mp4') || p.endsWith('.mkv') || p.endsWith('.webm') || p.endsWith('.avi') || p.endsWith('.mov');
}

export class NuvioExtractor extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'nuvio';
    this.label = 'Nuvio';
    this.ttl = 1800000; // 30min — Nuvio stream URLs often have short-lived tokens
  }

  supports(_ctx, _url, meta) {
    // Match any Nuvio source by meta.sourceId
    return NUVIO_SOURCE_IDS.has(meta?.sourceId);
  }

  async extractInternal(ctx, url, meta) {
    const referer = meta?.nuvioReferer || '';
    const forceHls = meta?.nuvioForceHls === true;
    const userAgent = meta?.nuvioUserAgent || '';
    // Origin header (Stellar: its CDN workers 403 without Origin: stellar.gdn).
    // Appended as origin= on /proxy URLs; the proxy sends it upstream AND
    // propagates it onto every rewritten m3u8 URL (whole-tree auth).
    const origin = meta?.nuvioOrigin || '';
    // Task 319 fix2: session-cookie channel (febbox/ShowBox class — the shegu
    // gate flaps; the player's request must always carry the session).
    const cookie = meta?.nuvioCookie || '';
    const hls = isHlsUrl(url);
    const videoFile = isVideoFileUrl(url);

    // Task 60: some Nuvio sources (Atlantic) ship ALREADY self-proxied URLs —
    // the addon's own /proxy with origin/referer/hls baked into the query
    // (peraspera payload masters need whole-tree header injection, which only
    // the proxy can do: iOS players never send custom headers). Ship them
    // unchanged — re-wrapping here would double every Render hop per segment.
    if (url.hostname === ctx.hostUrl.hostname && url.pathname === '/proxy') {
      return [{
        url,
        format: Format.hls,
        meta: { ...meta },
      }];
    }

    // Hub-family hosts (hubcloud/hubdrive/hubcdn/gdflix) are DOWNLOAD PAGES —
    // direct-shipping them is a guaranteed "[mpv] unrecognized file format"
    // (KMMovies' 15 hubcloud.foo/drive pages shipped raw this way). This
    // extractor sits BEFORE HubExtractor in the registry order, so returning
    // [] here lets the registry's fallback chain hand the URL to
    // HubExtractor, which resolves the page into real direct-file URLs.
    if (HUB_HOST_PATTERN.test(url.hostname)) {
      return [];
    }

    // hblinks.co archive pages — same poison class, dedicated extractor
    // downstream (HBLinks). Task 41: see DOWNLOAD_PAGE_HOST_PATTERN comment.
    if (!hls && !videoFile && DOWNLOAD_PAGE_HOST_PATTERN.test(url.hostname)) {
      return [];
    }

    // Embed/player PAGE hosts — never ship the raw HTML page (poison class).
    // Return [] so the registry fallback chain resolves via the dedicated
    // extractors (Megaplay / VidSrc / Vidzee / VidKing / EmbedResolver).
    // See EMBED_PAGE_HOST_PATTERN comment above.
    if (!hls && !videoFile && EMBED_PAGE_HOST_PATTERN.test(url.hostname)) {
      return [];
    }

    // Google Drive hosts don't support HTTP Range — route through /range-proxy
    // for Range translation so Stremio can seek. This applies to UHDMovies
    // (googleusercontent) and MoviesDrive (lh3.googleusercontent).
    // /range-proxy does NOT support Referer — Google URLs don't need Referer.
    if (url.hostname.includes('googleusercontent.com')) {
      const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', url.href);
      return [{
        url: proxyUrl,
        format: Format.mp4,
        meta: { ...meta },
      }];
    }

    // Task 54 fix4 — DATACENTER-EGRESS-BLOCKED referer hosts. Verified LIVE on
    // i-cdn-*.salsa436jam.com (cineby hdmovie family): the host serves plain
    // fetch 200 #EXTM3U (with the vidking referer) to residential/sandbox IPs
    // but 404s EVERYTHING from our Render datacenter egress — got-scraping AND
    // plain undici alike, so no /proxy fetcher strategy can ever work (the
    // fix3 fingerprint fallback cannot rescue an IP block). The playlist's
    // embedded IP signature is NOT enforced (a Render-signed URL fetched 200
    // from a different IP), so the PLAYER's residential IP + the vidking
    // referer via Stremio behaviorHints.proxyHeaders is the viable path —
    // same peraspera class as atlantic (nuvioDirectWithHeaders) / vixsrc.
    const DATACENTER_DIRECT_RE = /(^|\.)salsa\d*jam\.com$/i;
    if (DATACENTER_DIRECT_RE.test(url.hostname) && referer) {
      const requestHeaders = { Referer: referer };
      if (origin) requestHeaders['Origin'] = origin;
      if (userAgent) requestHeaders['User-Agent'] = userAgent;
      if (cookie) requestHeaders['Cookie'] = cookie;
      return [{
        url,
        format: videoFile ? Format.mp4 : Format.hls,
        meta: { ...meta },
        requestHeaders,
      }];
    }

    // Task 48: atlantic's peraspera.nbsycfzrpa4.workers.dev 429-blocks
    // DATACENTER IPs (Cloudflare) — server-side /proxy fetch fails for
    // everyone (502/429, both undici and got-scraping), but the PLAYER's
    // residential IP with Origin/Referer passes (exactly the request the real
    // site's browser makes — sandbox-verified 200). Ship the URL DIRECT with
    // requestHeaders → Stremio proxyHeaders on the final card. Opt-in via
    // meta.nuvioDirectWithHeaders (only the atlantic source sets it).
    if (meta?.nuvioDirectWithHeaders === true) {
      const requestHeaders = {};
      if (referer) requestHeaders['Referer'] = referer;
      if (origin) requestHeaders['Origin'] = origin;
      if (userAgent) requestHeaders['User-Agent'] = userAgent;
      if (cookie) requestHeaders['Cookie'] = cookie;
      return [{
        url,
        format: videoFile ? Format.mp4 : Format.hls,
        meta: { ...meta },
        requestHeaders,
      }];
    }

    // Routing strategy (same as HiAnime/AnimeKai pattern):
    //   - HLS + Referer → /proxy (proxy rewrites m3u8 URLs + sends Referer)
    //   - Ambiguous URL + Referer → /proxy with forceHls=1
    //   - MP4/MKV + Referer → direct URL with requestHeaders (proxyHeaders)
    //   - forceHls (no Referer) → /proxy with forceHls=1 (AniChan: m3u8 with
    //     relative variant URLs that need rewriting, but no Referer needed)
    //   - No Referer, no forceHls → direct URL
    if (referer && hls) {
      const proxyUrl = new URL('/proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', url.href);
      proxyUrl.searchParams.set('referer', referer);
      if (origin) proxyUrl.searchParams.set('origin', origin);
      return [{
        url: proxyUrl,
        format: Format.hls,
        meta: { ...meta },
      }];
    } else if (referer && !videoFile) {
      // Ambiguous URL with Referer — use forceHls so proxy detects HLS
      const proxyUrl = new URL('/proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', url.href);
      proxyUrl.searchParams.set('referer', referer);
      if (origin) proxyUrl.searchParams.set('origin', origin);
      proxyUrl.searchParams.set('forceHls', '1');
      return [{
        url: proxyUrl,
        format: Format.hls,
        meta: { ...meta },
      }];
    } else if (forceHls) {
      // forceHls without Referer — route through /proxy with forceHls=1
      // (AniChan m3u8 has relative variant URLs that need rewriting)
      const proxyUrl = new URL('/proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', url.href);
      if (origin) proxyUrl.searchParams.set('origin', origin);
      proxyUrl.searchParams.set('forceHls', '1');
      // Task 459: NekoWatch self-heal context — the ref rides the wrap AND is
      // propagated onto every rewritten child (rewriteM3u8Urls extraParams),
      // so a 403 invalid_hls_signature replay can re-mint server-side. Set
      // only by the nekowatch source; every other source unaffected.
      if (meta?.nuvioNekoRef) proxyUrl.searchParams.set('neko', String(meta.nuvioNekoRef));
      return [{
        url: proxyUrl,
        format: Format.hls,
        meta: { ...meta },
      }];
    } else if (referer) {
      // MP4/MKV with Referer → direct URL with requestHeaders
      const requestHeaders = { Referer: referer };
      if (userAgent) requestHeaders['User-Agent'] = userAgent;
      if (origin) requestHeaders['Origin'] = origin;
      if (cookie) requestHeaders['Cookie'] = cookie;
      return [{
        url,
        format: Format.mp4,
        meta: { ...meta },
        requestHeaders,
      }];
    } else if (cookie) {
      // No Referer but a session cookie → direct URL with requestHeaders
      // (Task 319 fix2: cinecat FEM shegu cards — the cookie rides every card,
      // Aether's transport contract; harmless when the gate is open).
      const requestHeaders = {};
      if (userAgent) requestHeaders['User-Agent'] = userAgent;
      requestHeaders['Cookie'] = cookie;
      return [{
        url,
        format: hls ? Format.hls : Format.mp4,
        meta: { ...meta },
        requestHeaders,
      }];
    } else {
      // No Referer → direct URL
      return [{
        url,
        format: hls ? Format.hls : Format.mp4,
        meta: { ...meta },
      }];
    }
  }
}
