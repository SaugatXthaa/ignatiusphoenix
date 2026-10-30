// src/extractor/UqLoad.js
// Task 178: UqLoad extractor — Movix onboarding wave 1.
//
// api.movix.cash player_links include uqload.<tld>/embed-*.html pages.
// MEASURED extraction path (live, Inception embed bat0b9dlv6rx):
//   1. GET the embed page with Referer: https://lecteurvideo.com/ — movix's
//      own iframe_src host (the API returns `iframe_src` on that domain; the
//      source passes it through as meta.referer). movix.cash referer on the
//      PAGE → "Video embed restricted for this domain".
//   2. The page carries ONE p.a.c.k.e.d script whose unpacked code is a
//      jwplayer("vplayer").setup({sources:[{file:"…"}]}). unpackEval (the
//      shared FileMoon-family helper) yields a SIGNED HLS master:
//      https://strm<N>.uqload.<tld>/hls2/…/master.m3u8?t=…&e=14400 (4h).
//   3. PLAYBACK referer matrix (measured against the signed master):
//        none / lecteurvideo.com (any path) / uqload.vc embed  → 403
//        https://movix.cash / https://google.com               → 200 #EXTM3U
//      → uqload's CDN blocks EMBED-style referers and requires a site-level
//      one. The token also binds to the requesting IP (`i=` param), so the
//      card MUST ride the addon's own /proxy (server = same egress that
//      extracted); requestHeaders here trigger exactly that wrap.
// Unsolved this wave (dropped honestly by the registry, no dead cards):
//   veev.to (dood flow retired — no pass_md5 markers), waaw.to / vidmoly
//   (_0x-obfuscated player, needs a dedicated RE session), emmmmbed.com
//   (CF challenge, 403 even via got-scraping), wishonly.site (StreamHG,
//   JS-rendered /d/ page), coflix.upn.one.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
import { unpackEval } from '../utils/embed.js';
// Task 390 (audit-cf-run1: got-tier UqLoad.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// uqload rotates TLDs constantly (com/co/io/cx/vc/… measured in the wild);
// match the brand with any single-label or two-label TLD tail.
const UQLOAD_HOST_RE = /(^|\.)uqload\.[a-z]{2,3}(\.[a-z]{2,3})?$/i;
// Signed links live ~4h (e=14400) but are IP-bound; re-extract well inside
// that window so /proxy always holds a fresh token from THIS egress.
const EXTRACT_TTL = 60 * 60 * 1000; // 1h
const PAGE_REFERER_FALLBACK = 'https://lecteurvideo.com/';
const PLAYBACK_REFERER = 'https://movix.cash/';

export class UqLoad extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'uqload';
    this.label = 'UqLoad';
    this.ttl = EXTRACT_TTL;
  }

  supports(_ctx, url) {
    return UQLOAD_HOST_RE.test(url.hostname) && /\/embed-/i.test(url.pathname);
  }

  async extractInternal(ctx, url, meta) {
    // CRITICAL (measured): the signed media token BINDS to the fingerprint
    // that fetched the embed page. Mixing clients — Fetcher (node TLS) for
    // the embed and /proxy's got-scraping TLS for the media — 403s the whole
    // chain immediately, even with matching UA/referer. Fetch the embed with
    // got-scraping (http2:false — uqload's CDN also 403s HTTP/2) so the
    // /proxy's own got-scraping h1 fetches present the SAME fingerprint.
    const { gotScraping } = await import('got-scraping');
    const pageHeaders = {
      'User-Agent': BROWSER_UA,
      // The Movix source passes meta.referer = iframe_src (lecteurvideo.com
      // origin) — the referer the embed page accepts. movix.cash on the PAGE
      // answers "Video embed restricted for this domain".
      Referer: meta?.referer || PAGE_REFERER_FALLBACK,
    };

    let html = '';
    try {
      assertPublicProbeEntry(url); // the embed URL rides the card — refusal short-circuits the Fetcher re-dial below
      const res = await gotScraping.get(url.href, {
        headers: pageHeaders,
        timeout: { request: 15000 },
        throwHttpErrors: false,
        followRedirect: true,
        http2: false,
      });
      assertPublicFinalHopUrl(res && res.url);
      if (res.statusCode >= 200 && res.statusCode < 300) html = res.body || '';
    } catch (e) {
      if (e?.code === 'EGRESS_PRIVATE') throw new NotFoundError('uqload embed: egress-refused'); // refusal is FINAL — never re-dial the same URL via the Fetcher
      /* fall through to the Fetcher — an unusable token will 403 at
         play time and the stream gate/pipeline degrades honestly */
    }
    if (!html) {
      try {
        html = await this.fetcher.text(ctx, url, { headers: pageHeaders, timeout: 15000 });
      } catch { /* both transports failed */ }
    }
    if (!html || !/eval\(function\(p,a,c,k,e/.test(html)) {
      throw new NotFoundError('uqload embed: no packed player');
    }
    const unpacked = unpackEval(html);
    const fileMatch = unpacked.match(/file:\s*"([^"]+)"/);
    if (!fileMatch || !fileMatch[1]) {
      throw new NotFoundError('uqload embed: no sources file');
    }
    const fileUrl = fileMatch[1];
    const format = /\.m3u8/i.test(fileUrl) ? Format.hls : Format.mp4;

    // Ship through the addon's own /proxy: the token binds to the extracting
    // fingerprint, and uqload's CDN 403s embed-style/empty referers. The
    // /proxy forwards referer upstream AND propagates it onto every rewritten
    // m3u8 child URL, so the whole variant/segment tree authenticates.
    const proxyUrl = new URL('/proxy', ctx.hostUrl);
    proxyUrl.searchParams.set('url', fileUrl);
    proxyUrl.searchParams.set('referer', PLAYBACK_REFERER);
    if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');

    return [{
      url: proxyUrl,
      format,
      meta: { ...meta },
    }];
  }
}
