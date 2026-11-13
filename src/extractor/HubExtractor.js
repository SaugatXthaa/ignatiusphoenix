// src/extractor/HubExtractor.js
// Ported from research/webstreamr-mbg/src/extractor/HubExtractor.ts

import bytes from 'bytes';
import * as cheerio from 'cheerio';
import { Format } from '../types.js';
import { DEAD_HUBCLOUD_HOSTS, findCountryCodes, findHeight, HUB_HOST_PATTERN, HUBCLOUD_CACHE_TTL } from '../utils/index.js';
import { Extractor } from './Extractor.js';
import { HubCloud, isDirectFileUrl } from './HubCloud.js';
import { assertPublicProbeHop, assertPublicProbeUrl } from '../utils/guardedProbe.cjs';

// Task 209: gdflix 302-unwrap escape hatch. The signed instant.busycdn token
// 302-redirects to fastdl-one.pages.dev/?url=<googleusercontent direct>; the
// addon Fetcher follows redirects silently, so we need a redirect-bypass peek
// to read the Location. curl one-shot (same JA3-passing transport cf-fetch
// uses) — only runs when an instant token exists on the page.
import { createRequire as _createRequire } from 'module';
const _require = _createRequire(import.meta.url);
const { execFile } = _require('child_process');
function _curlRedirectTarget(u) {
  // Task 390 (audit-cf-run1: hubextractor-curl-redirect-peek): the instant
  // token URL is upstream-derived — entry policy (name + DNS) before curl
  // dials it, and the adopted %{redirect_url} Location is name-policy
  // re-checked before it leaves this resolver (refusal → '' = the existing
  // failure return; caller skips the instant branch).
  // Task 550 (audit-cf-run15 F2, confirmed-low hubextractor-curl-peek-url-
  // globbing): `-g` first in the argv — this peek builds its OWN curl argv
  // (independent of cf-fetch's builder), so it carried the same default
  // URL-globbing: {} / [] in the upstream-derived instant-token URL would
  // expand into multiple dials after the entry policy validated the raw
  // spelling. One literal HEAD peek at the exact policy-checked URL.
  return assertPublicProbeHop(u).then((parsed) => new Promise((resolve) => {
    execFile('curl', ['-g', '-s', '-o', '/dev/null', '-w', '%{redirect_url}', '-I', '--max-time', '12', '--proto', '=http,https', '-A',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', '--', parsed.href],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 64 * 1024 }, (e, stdout) => {
        const loc = e ? '' : String(stdout || '').trim();
        if (!loc) { resolve(''); return; }
        try { assertPublicProbeUrl(loc); resolve(loc); } catch { resolve(''); }
      });
  })).catch(() => '');
}

/** True CDN (GDrive) vs HubCloud host that would duplicate. */
const isCdnDirectUrl = (url) => /googleusercontent\.com/.test(url.hostname);

/**
 * Task 41 (OOM fix): delegation is only for PAGES that need redirect-chain
 * parsing. A direct file URL (r2.dev / .mkv / …) handed to
 * HubCloud.extractInternal gets fetched as text — buffering the WHOLE VIDEO
 * in memory (kernel OOM-kill observed). File URLs are already playable
 * cards; never delegate them.
 */
const shouldDelegateToHubCloud = (url) => !isCdnDirectUrl(url) && !isDirectFileUrl(url);

/** FNV-1a hash of URL pathname — unique bingeGroup per CDN link */
export const cdnHash = (url) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < url.pathname.length; i++) {
    hash ^= url.pathname.charCodeAt(i);
    hash = (hash * 0x01000193) >>> 0;
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 4);
};

const DEFAULT_EVICTION_THRESHOLD = 64;

export class HubExtractor extends Extractor {
  constructor(fetcher, logger, hubCloud, evictionThreshold) {
    super(fetcher, logger);
    this.id = 'hub';
    this.label = 'HubCloud';
    this.lazyExtract = true;
    this.cacheVersion = 2;
    this.ttl = HUBCLOUD_CACHE_TTL;
    this.hubCloud = hubCloud ?? new HubCloud(fetcher, logger);
    this.evictionThreshold = evictionThreshold ?? DEFAULT_EVICTION_THRESHOLD;
    this.resolutionCache = new Map();
    this.hubCdnCache = new Map();
  }

  supports(_ctx, url) {
    return HUB_HOST_PATTERN.test(url.hostname);
  }

  // Resolve to canonical form for cache key; hubcdn→hubcloud strip, hubcloud strip ?token=, hubdrive resolve→strip
  async normalizeAsync(ctx, url) {
    // HubCDN: resolve→hubcloud canonical or as-is for direct video hosts
    if (/hubcdn/.test(url.hostname)) {
      try {
        const result = await this.resolveHubCdnUrl(ctx, url);
        if (result?.delegateToHubCloud) {
          return this.stripQueryParams(result.url);
        }
      } catch {
        // fall through
      }
      return url;
    }

    // HubCloud: strip ephemeral ?token= for canonical cache key only
    if (/hubcloud/.test(url.hostname)) {
      return this.stripQueryParams(url);
    }

    // HubDrive: resolve→hubcloud then strip query params
    const cached = this.resolutionCache.get(url.href);
    if (cached && Date.now() - cached.ts < HUBCLOUD_CACHE_TTL) {
      return this.stripQueryParams(cached.url);
    }

    try {
      const resolved = await this.resolveHubDriveToHubCloud(ctx, url);
      if (resolved) {
        this.resolutionCache.set(url.href, { url: resolved.url, meta: resolved.meta, ts: Date.now() });
        if (this.resolutionCache.size > this.evictionThreshold) {
          this.evictExpired(this.resolutionCache);
        }
        return this.stripQueryParams(resolved.url);
      }
    } catch {
      // fall through
    }

    return url;
  }

  async extractInternal(ctx, url, meta) {
    if (DEAD_HUBCLOUD_HOSTS.has(url.hostname)) {
      return [];
    }

    // HubCDN → may redirect to HubCloud (needs further extraction) or direct video URL
    if (/hubcdn/.test(url.hostname)) {
      try {
        const result = await this.resolveHubCdnUrl(ctx, url);
        if (!result) return [];
        if (result.delegateToHubCloud) {
          try {
            return await this.hubCloud.extractInternal(ctx, result.url, meta);
          } catch (e) { this.logger?.warn?.(`hubcdn delegate failed: ${String(result.url).slice(0, 80)} (${e?.message || e})`); return []; }
        }
        // True CDN direct URL (googleusercontent.com)
        // Google's video-downloads.googleusercontent.com doesn't support HTTP
        // Range requests — route through /range-proxy for Range translation
        // so Stremio can seek in the video.
        if (result.url.hostname.includes('googleusercontent.com')) {
          const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
          proxyUrl.searchParams.set('url', result.url.href);
          return [{
            url: proxyUrl,
            format: Format.mp4,
            meta: { ...meta, extractorId: `hub_cdn_${cdnHash(url)}` },
            label: 'HubCloud (CDN)',
          }];
        }
        return [{
          url: result.url,
          format: Format.unknown,
          meta: { ...meta, extractorId: `hub_cdn_${cdnHash(url)}` },
          label: 'HubCloud (CDN)',
        }];
      } catch (e) {
        // r19 audit fix: silent [] → diagnosable warn.
        this.logger?.warn?.(`hubcdn extraction failed for ${url.href.slice(0, 80)} (${e?.message || e})`);
        return [];
      }
    }

    // Gyanigurus → resolve to hubdrive.tips, then delegate to hubdrive resolution
    if (/gyanigurus/.test(url.hostname)) {
      const cached = this.resolutionCache.get(url.href);
      if (cached && Date.now() - cached.ts < HUBCLOUD_CACHE_TTL) {
        try {
          const enrichedMeta = { ...cached.meta, ...meta };
          return await this.extractViaHubCloud(ctx, cached.url, enrichedMeta);
        } catch (e) { this.logger?.warn?.(`gyanigurus cached-resolution extract failed (${e?.message || e})`); return []; }
      }

      // Fetch gyanigurus page and find hubdrive.tips link
      try {
        const html = await this.fetcher.text(ctx, url, { headers: { Referer: url.href } });
        const $ = cheerio.load(html);
        let hubDriveUrl = null;
        $('a').each((_i, el) => {
          if (hubDriveUrl) return;
          const href = $(el).attr('href');
          if (href && /hubdrive/.test(href)) hubDriveUrl = href;
        });
        if (hubDriveUrl) {
          const resolved = new URL(hubDriveUrl);
          this.resolutionCache.set(url.href, { url: resolved, ts: Date.now(), meta: {} });
          return await this.extractViaHubCloud(ctx, resolved, meta);
        }
      } catch (e) {
        // r19 audit fix: silent [] → diagnosable warn.
        this.logger?.warn?.(`gyanigurus page fetch/parse failed for ${url.href.slice(0, 80)} (${e?.message || e})`);
        return [];
      }
      return [];
    }

    // HubDrive → always do fresh extraction (skip resolution cache to avoid
    // sourceId conflicts when multiple sources return the same hubdrive URL)
    if (/hubdrive/.test(url.hostname)) {
      return this.extractViaHubCloud(ctx, url, meta);
    }

    // Task 209: gdflix pages (new<g>.gdflix.<tld>/file|d/<id>) — dedicated
    // resolver. The generic hubcloud delegation returned [] for these
    // (measured live: KatDrama's Mufasa card new4.gdflix.dad/file/z7BoWKRZ9I
    // → "Fallback: trying hub" → 0). Page shape (measured 2026-10-07):
    //   - instant.busycdn.xyz/<hex>::<hex>?bytes=…  signed instant token →
    //     302 → fastdl-one.pages.dev/?url=<video-downloads.googleusercontent…>
    //   - pixeldrain.dev/u/<id> mirrors (206 video/x-matroska measured)
    //   - /cflare/<n>/<id> + /cloud/<n>/<id> internal routes (JS pages)
    // googleusercontent finals get the same /range-proxy wrap as the hubcdn
    // branch below; pixeldrain finals ship direct (Range-capable, no Referer).
    if (/gdflix/i.test(url.hostname)) {
      const cachedG = this.resolutionCache.get(url.href);
      if (cachedG && Date.now() - cachedG.ts < HUBCLOUD_CACHE_TTL) {
        return this._gdflixCards(ctx, cachedG.url, meta);
      }
      try {
        const html = await this.fetcher.text(ctx, url, { headers: { Referer: url.href } });
        if (!html || html.length < 400) return [];
        // 1. instant.busycdn signed token → unwrap → googleusercontent direct
        const instant = html.match(/https?:\/\/instant\.busycdn\.xyz\/[A-Za-z0-9]+::[A-Za-z0-9]+\?[^"'\s<>]+/);
        if (instant) {
          const target = await _curlRedirectTarget(instant[0]);
          const gUrl = target ? decodeURIComponent((target.match(/[?&]url=(https?:[^&]+)/) || [])[1] || '') : '';
          if (gUrl && /googleusercontent\.com/.test(gUrl)) {
            this._cacheResolution(url.href, new URL(gUrl), meta);
            return this._gdflixCards(ctx, new URL(gUrl), meta);
          }
        }
        // 2. pixeldrain mirror → direct api link (Range-capable CDN)
        const pd = html.match(/pixeldrain\.(?:com|dev)\/u\/([A-Za-z0-9]+)/);
        if (pd) {
          const pdUrl = new URL(`https://pixeldrain.com/api/file/${pd[1]}?download`);
          this._cacheResolution(url.href, pdUrl, meta);
          return this._gdflixCards(ctx, pdUrl, meta);
        }
        return [];
      } catch {
        return [];
      }
    }

    // HubCloud → delegate directly
    return await this.hubCloud.extractInternal(ctx, url, meta);
  }

  // Task 209: card builders for gdflix finals (shared by fresh + cached paths)
  _cacheResolution(href, url, _meta) {
    if (this.resolutionCache.size >= DEFAULT_EVICTION_THRESHOLD) {
      const oldest = this.resolutionCache.keys().next().value;
      this.resolutionCache.delete(oldest);
    }
    this.resolutionCache.set(href, { url, ts: Date.now(), meta: {} });
  }

  async _gdflixCards(ctx, finalUrl, meta) {
    if (/googleusercontent\.com/.test(finalUrl.hostname)) {
      // Google's CDN doesn't support HTTP Range — /range-proxy translates
      // (same contract as the hubcdn branch and Task 199)
      const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', finalUrl.href);
      return [{
        url: proxyUrl,
        format: Format.mp4,
        meta: { ...meta, extractorId: `gdflix_${cdnHash(finalUrl)}` },
        label: 'GDFlix (CDN)',
      }];
    }
    // pixeldrain api link — direct play, Range-capable (206 measured),
    // NO Referer (pixeldrain 403s Referer'd requests — NO_REFERER_HOSTS class)
    return [{
      url: finalUrl,
      format: Format.unknown,
      meta: { ...meta, extractorId: `gdflix_${cdnHash(finalUrl)}` },
      label: 'GDFlix',
    }];
  }

  // Resolve HubDrive page to HubCloud URL + page metadata
  async resolveHubDriveToHubCloud(ctx, url) {
    let html;
    try {
      html = await this.fetcher.text(ctx, url, { headers: { Referer: url.href } });
    } catch {
      return null;
    }

    const $ = cheerio.load(html);
    const hubCloudUrl = this.findHubCloudUrl($);
    if (!hubCloudUrl) return null;

    return { url: hubCloudUrl, meta: this.extractHubDriveMeta($) };
  }

  // Extract metadata from HubDrive page (title, countryCodes, height, bytes)
  extractHubDriveMeta($) {
    const pageTitle = $('title').text().replace(/^HubDrive\s*\|\s*/, '').trim();
    const fileSizeText = $('td').filter((_i, el) => $(el).text().trim() === 'File Size').next().text().trim();
    const countryCodes = findCountryCodes(pageTitle);
    const height = findHeight(pageTitle);

    return {
      ...(pageTitle && { title: pageTitle }),
      ...(countryCodes.length > 0 && { countryCodes }),
      ...(height !== undefined && { height }),
      ...(fileSizeText && { bytes: bytes.parse(fileSizeText) }),
    };
  }

  // Find HubCloud link on HubDrive page
  findHubCloudUrl($) {
    const hubCloudUrl = $('a:contains("HubCloud")')
      .map((_i, el) => {
        const href = $(el).attr('href');
        if (!href) return null;
        try {
          const parsed = new URL(href);
          if (DEAD_HUBCLOUD_HOSTS.has(parsed.hostname)) return null;
          return parsed;
        } catch {
          return null;
        }
      })
      .get(0);

    return hubCloudUrl ?? null;
  }

  // Fallback extraction when normalizeAsync resolution failed
  async extractViaHubCloud(ctx, url, meta) {
    const headers = { Referer: meta.referer ?? url.href };

    let html;
    try {
      html = await this.fetcher.text(ctx, url, { headers });
    } catch {
      return [];
    }

    const $ = cheerio.load(html);
    const hubCloudUrl = this.findHubCloudUrl($);

    if (!hubCloudUrl) {
      return [];
    }

    const hubDriveMeta = this.extractHubDriveMeta($);
    const enrichedMeta = { ...hubDriveMeta, ...meta, countryCodes: [...new Set([...(hubDriveMeta.countryCodes ?? []), ...(meta.countryCodes ?? [])])] };

    try {
      return await this.hubCloud.extractInternal(ctx, hubCloudUrl, enrichedMeta);
    } catch {
      return [];
    }
  }

  evictExpired(cache) {
    const now = Date.now();
    for (const [key, entry] of cache) {
      if (now - entry.ts >= HUBCLOUD_CACHE_TTL) {
        cache.delete(key);
      }
    }
  }

  // Resolve HubCDN URL with in-memory cache to avoid double-fetch between normalizeAsync and extractInternal
  async resolveHubCdnUrl(ctx, url) {
    const cached = this.hubCdnCache.get(url.href);
    if (cached && Date.now() - cached.ts < HUBCLOUD_CACHE_TTL) {
      return cached.result;
    }

    const headers = { Referer: url.href };
    const html = await this.fetcher.text(ctx, url, { headers });
    const result = this.extractHubCdnUrl(html);

    if (result) {
      this.hubCdnCache.set(url.href, { result, ts: Date.now() });
      if (this.hubCdnCache.size > this.evictionThreshold) {
        this.evictExpired(this.hubCdnCache);
      }
    }

    return result;
  }

  // Unified HubCDN extraction — handles /dl/?link=, ?r=BASE64, <a id="vd">, googleusercontent
  extractHubCdnUrl(html) {
    // Pattern 1: var reurl = "..."
    const reurlMatch = html.match(/var\s+reurl\s*=\s*["']([^"']+)["']/);
    if (reurlMatch?.[1]) {
      const reurlValue = reurlMatch[1];

      // 1a: /dl/?link=URL → extract link param
      if (reurlValue.includes('hubcdn') && reurlValue.includes('/dl/?link=')) {
        try {
          const linkParam = new URL(reurlValue).searchParams.get('link');
          if (linkParam) {
            const targetUrl = new URL(linkParam);
            return { url: targetUrl, delegateToHubCloud: shouldDelegateToHubCloud(targetUrl) };
          }
        } catch { /* fallthrough */ }
      }

      // 1b: ?r=BASE64 → decode (alternative mirror format)
      const rMatch = reurlValue.match(/[?&]r=([A-Za-z0-9+/=]+)/);
      if (rMatch?.[1]) {
        try {
          const decoded = atob(rMatch[1]);
          const linkMatch = decoded.match(/[?&]link=(.+)$/);
          const finalUrl = linkMatch?.[1] ? new URL(decodeURIComponent(linkMatch[1])) : new URL(decoded);
          return { url: finalUrl, delegateToHubCloud: shouldDelegateToHubCloud(finalUrl) };
        } catch { /* fallthrough */ }
      }

      // 1c: Plain URL (direct video URL — skip self-referential hubcdn/dl/ URLs)
      if (!reurlValue.includes('/dl/?link=')) {
        try {
          const directUrl = new URL(reurlValue);
          return { url: directUrl, delegateToHubCloud: shouldDelegateToHubCloud(directUrl) };
        } catch { /* fallthrough */ }
      }
    }

    // Pattern 2: <a id="vd" href='URL'>
    const vdMatch = html.match(/<a\s+id=["']vd["']\s+href=["']([^"']+)["']/i);
    if (vdMatch?.[1]) {
      try {
        const vdUrl = new URL(vdMatch[1]);
        return { url: vdUrl, delegateToHubCloud: shouldDelegateToHubCloud(vdUrl) };
      } catch { /* next */ }
    }

    // Pattern 3: any googleusercontent.com URL (fallback) — always CDN direct
    const gdriveMatch = html.match(/(https?:\/\/[^\s"'<>]*googleusercontent\.com[^\s"'<>]*)/);
    if (gdriveMatch?.[1]) {
      try {
        return { url: new URL(gdriveMatch[1]), delegateToHubCloud: false };
      } catch { /* next */ }
    }

    return null;
  }

  // Strip query params for canonical cache key
  stripQueryParams(url) {
    const canonical = new URL(url);
    canonical.search = '';
    return canonical;
  }
}
