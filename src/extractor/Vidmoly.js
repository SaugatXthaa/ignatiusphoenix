// src/extractor/Vidmoly.js
// Task 179 (wave 2): vidmoly extractor — Movix delivery.
//
// MEASURED (Task 179, live probes across 10 Movix titles):
//   - Movix emits http://vidmoly.me/embed-<id>.html links.
//   - Redirect map: vidmoly.me/* → 302 → vidmoly.biz/embed-embed-<id>.html
//     (the 'embed-' prefix DOUBLES on the .biz host). Auto-following
//     redirects then 301-strips the id (biz/embed-embed.html → branded
//     not-found shell) — so this extractor walks the map MANUALLY,
//     fetchRedirect:false, one hop at a time.
//   - UPSTREAM-DEAD CLASS: every Movix-provided id (10/10 titles) lands on
//     vidmoly's own "This video not found!" shell (host alive, CF-fronted,
//     uploads deleted). The extractor still implements the full resolve so
//     revived/re-uploaded ids deliver with zero code change: a live page
//     (>4KB, no not-found marker) is parsed for p.a.c.k.e.d jwplayer
//     file: (shared unpackEval) then plain m3u8/mp4 literals; ships through
//     /proxy with the site referer; everything else is honest NotFound.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
import { unpackEval } from '../utils/embed.js';
// Task 390 (audit-cf-run1: got-bare-fetch Vidmoly.js): entry+final-hop egress policy on scraper rungs (final-hop helper from egress-guard.cjs)
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const VIDMOLY_HOST_RE = /(^|\.)vidmoly\.[a-z]{2,3}(\.[a-z]{2,3})?$/i;
const SITE_REFERER = 'https://vidmoly.biz/';
const NOT_FOUND_MARKERS = [/this video not found/i, /error-message/i];
const PAGE_TTL = 30 * 60 * 1000;

export class Vidmoly extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'vidmoly';
    this.label = 'Vidmoly';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    return VIDMOLY_HOST_RE.test(url.hostname) && (/\/embed-/i.test(url.pathname) || /^\/(e|w)\//i.test(url.pathname));
  }

  async extractInternal(ctx, url, meta) {
    const { gotScraping } = await import('got-scraping');
    const headers = {
      'User-Agent': BROWSER_UA,
      Referer: meta?.referer && /^https?:\/\//.test(meta.referer) ? meta.referer : SITE_REFERER,
      Accept: 'text/html,*/*',
    };

    // Walk the measured redirect map manually — auto-follow gets the id
    // stripped by the not-found 301 (measured).
    let current = url.href;
    let body = '';
    for (let hop = 0; hop < 3 && !body; hop++) {
      let res;
      try {
        assertPublicProbeEntry(current); // each hop (walk re-dials adopted Locations) must pass the name policy
        res = await gotScraping.get(current, {
          headers, timeout: { request: 15000 }, throwHttpErrors: false,
          followRedirect: false, http2: false,
        });
        assertPublicFinalHopUrl(res && res.url);
      } catch {
        throw new NotFoundError('vidmoly: embed unreachable');
      }
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        // task180: malformed Location must degrade honestly, not throw past
        // NotFoundError into an external error card.
        try {
          current = new URL(res.headers.location, current).href;
        } catch {
          throw new NotFoundError('vidmoly: malformed redirect location');
        }
        continue;
      }
      if (res.statusCode >= 200 && res.statusCode < 300) body = res.body || '';
      break;
    }
    if (!body) throw new NotFoundError('vidmoly: no embed page');
    if (NOT_FOUND_MARKERS.some((re) => re.test(body)) || body.length < 4000) {
      throw new NotFoundError('vidmoly: upload not found (upstream-dead id)');
    }

    // Live page: p.a.c.k.e.d jwplayer first (the family's standard player),
    // then plain literals.
    let fileUrl = '';
    if (/eval\(function\(p,a,c,k,e/.test(body)) {
      try {
        const unpacked = unpackEval(body);
        const m = unpacked.match(/file:\s*"([^"]+)"/);
        if (m?.[1]) fileUrl = m[1];
      } catch { /* fall through to literals */ }
    }
    if (!fileUrl) {
      const m = body.match(/(https?:)?\/\/[^"'\s]+\.m3u8[^"'\s]*/i);
      if (m) fileUrl = m[0].startsWith('//') ? `https:${m[0]}` : m[0];
    }
    if (!fileUrl) {
      const m = body.match(/(https?:)?\/\/[^"'\s]+\.mp4[^"'\s]*/i);
      if (m) fileUrl = m[0].startsWith('//') ? `https:${m[0]}` : m[0];
    }
    if (!fileUrl) throw new NotFoundError('vidmoly: no playable file on page');

    const format = /\.m3u8/i.test(fileUrl) ? Format.hls : Format.mp4;
    const proxyUrl = new URL('/proxy', ctx.hostUrl);
    proxyUrl.searchParams.set('url', fileUrl);
    proxyUrl.searchParams.set('referer', SITE_REFERER);
    if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');

    return [{ url: proxyUrl, format, meta: { ...meta } }];
  }
}
