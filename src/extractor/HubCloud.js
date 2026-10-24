// src/extractor/HubCloud.js
// Ported from research/webstreamr-mbg/src/extractor/HubCloud.ts

import bytes from 'bytes';
import * as cheerio from 'cheerio';
import { Format } from '../types.js';
import { findCountryCodes, findHeight, HUBCLOUD_CACHE_TTL } from '../utils/index.js';
import { Extractor } from './Extractor.js';
import { encodeDl } from '../utils/playtimeResolve.js';
// Task 337 (run-10, confirmed medium scraper-content-fetch-rungs-egress-policy-parity):
// these three probe/resolve rungs fetch UPSTREAM-RESOLVED URLs with zero egress
// policy (run-10 loopback fixture T1-T8 fetched private targets here). Every
// fetch now rides the shared guarded-probe helper: entry name+DNS policy,
// connect-time validation on EVERY followed redirect hop, final-hop re-check.
import { guardedProbeFetch, assertPublicProbeUrl } from '../utils/guardedProbe.cjs';
import { isPublicHttpUrl } from '../utils/egress-guard.cjs';

/**
 * Task 41 (OOM fix): direct MEDIA FILE URLs must never be fetched as text or
 * delegated to HubCloud.extractInternal — that method fetches the URL as TEXT
 * to parse a redirect page, so handing it a file URL buffers the WHOLE VIDEO
 * in memory (observed: 3.4 GB RSS → kernel OOM-kill during a single merged
 * /stream request, after hubcdn pages began flowing through HubExtractor via
 * hblinks.co archives). Returns true for hosts/paths that ARE the media file
 * itself. Exported for HubExtractor's delegation decision too.
 */
export function isDirectFileUrl(url) {
  if (/\.r2\.dev$|(^|\.)r2\.cloudflarestorage\.com$/i.test(url.hostname)) return true;
  return /\.(mkv|mp4|avi|webm|mov|m3u8|ts)$/i.test(url.pathname);
}

/** Delay before retrying Hop 1 after a failed Hop 2 (ms). */
const RETRY_DELAY_MS = 2500;

const SERVER_CATEGORIES = [
  { buttonIncludes: 'FSLv2', buttonExcludes: '', label: 'HubCloud (FSLv2)', extractorId: 'hubcloud_fslv2', priority: 4, seekable: true },
  { buttonIncludes: 'FSL', buttonExcludes: 'FSLv2', label: 'HubCloud (FSL)', extractorId: 'hubcloud_fsl', priority: 5, seekable: true },
  // Task 98: the 10Gbps button now points to pixel.hubcloud.ist/?id=<hex> —
  // an HTML 302-CHAIN (pixel.hubcloud.ist → pixel.<rand>.workers.dev →
  // gamerxyt.com/dl.php?link=<DIRECT>) whose link= param IS the final direct
  // file URL — measured live as video-downloads.googleusercontent.com (the
  // same class hdhub4u's CDN button yields). The old design shipped the raw
  // pixel.hubcloud.* HTML page URL, which the StreamResolver filter then
  // dropped entirely ("dead workers 500" era comment) — so every 10Gbps
  // card vanished. resolvePixelChain: true makes the extractor walk the 302
  // chain server-side and emit the FINAL direct URL (range-proxy-wrapped for
  // google-family per HubExtractor's CDN convention).
  // Task 199 (user report: "4khdhub proxied streams show a 502 gateway error
  // and are not seekable"): the Task 98 assumption that the google final is
  // "the same playable + seekable form other addons deliver" is WRONG —
  // re-measured 2026-10-07: video-downloads.googleusercontent.com answers
  // 200 + FULL body to EVERY Range form (Task 183's 'linear' class — libav
  // marks the stream non-seekable) and intermittently answers 5xx / 502 on
  // expired download tickets, which is exactly the user's 502 + no-seek
  // report on the 4KHDHub 10Gbps cards. Meanwhile the SAME hubcloud page's
  // FSL/FSLv2 button (same file, same #size bytes — verified on Obsession:
  // 27.27GB/21.87GB/27.93GB pairs) lands on R2/workers.dev finals that
  // answer true 206 at shallow AND multi-GB offsets. seekable:false makes
  // the Task 123 same-bytes dedupe below drop the 10Gbps google card
  // whenever its seekable sibling exists (identical drop rule as the PDL
  // class); when 10Gbps is the ONLY server on the page the card still ships
  // (fail-open, linear playback) with an honest meta.noSeek label.
  { buttonIncludes: '10Gbps', buttonExcludes: '', label: 'HubCloud (10Gbps)', extractorId: 'hubcloud_fast', priority: 2, seekable: false, resolvePixelChain: true },
  // PixelServer : 2 must come BEFORE PixelServer — otherwise 'PixelServer'
  // matches first and 'PixelServer : 2' (which links to pixeldrain.dev)
  // is never tested.
  { buttonIncludes: 'PixelServer : 2', buttonExcludes: '', label: 'HubCloud (PixelDrain)', extractorId: 'hubcloud_pixeldrain', priority: 6, seekable: true,
    transformUrl: (url) => {
      // pixeldrain.dev/u/{id} → pixeldrain.dev/api/file/{id}
      // (the /u/ page is an HTML viewer, /api/file/ returns the raw video)
      // Task 92: WITHOUT the ?download param — measured live, ?download makes
      // pixeldrain answer Content-Disposition: attachment (browser/web players
      // turn that into a FILE DOWNLOAD instead of playback) while the bare
      // /api/file/{id} answers Content-Disposition: inline with identical
      // 206/Range support → direct playable.
      const m = url.match(/pixeldrain\.(?:dev|com)\/u\/([^?&]+)/);
      if (m) return `https://pixeldrain.dev/api/file/${m[1]}`;
      const api = url.match(/pixeldrain\.(?:dev|com)\/api\/file\/([^?&]+)/);
      if (api) return `https://pixeldrain.dev/api/file/${api[1]}`;
      return url;
    }
  },
  { buttonIncludes: 'PixelServer', buttonExcludes: '', label: 'HubCloud (PxlSrv)', extractorId: 'hubcloud_pixelserver', priority: 3, seekable: true },
  { buttonIncludes: 'PDL', buttonExcludes: '', label: 'HubCloud (PDL)', extractorId: 'hubcloud_pdl', priority: 1, seekable: false,
    // Task 92: PDL links arrive as pixeldrain /api/file/{id}?download — the
    // ?download param flips pixeldrain to Content-Disposition: attachment
    // (download semantics). Strip it exactly like the PixelDrain category.
    transformUrl: (url) => {
      const api = url.match(/pixeldrain\.(?:dev|com)\/(?:api\/file|u)\/([^?&]+)/);
      if (api) return `https://pixeldrain.dev/api/file/${api[1]}`;
      return url;
    }
  },
  { buttonIncludes: 'Download File', buttonExcludes: '', label: 'HubCloud (Download)', extractorId: 'hubcloud_direct', priority: 0, seekable: true,
    // Task 92: hubcloud's "Download File" workers.dev URLs (terapiyoNNN class)
    // flap between 206 and 403 — measured live: same URL 206 at issue time,
    // 403 two minutes later, 206 again at +5min; some hosts 403 the first two
    // requests then 200. A dead card = "can't play" in Stremio. Liveness-gate
    // these URLs (Range GET, one flap-tolerant retry) and drop them when they
    // refuse to stream — same honest-card doctrine as the animezey probe gate.
    validate: true,
  },
];

const LABEL_TO_SEEKABLE = new Map(
  SERVER_CATEGORIES.map(c => [c.label, c.seekable]),
);

// Task 150: exported for the play-time /dl resolver (playtimeResolve.js)
// which re-walks drive pages fresh — same redirect grammar, single source.
export const REDIRECT_STRATEGIES = [
  html => html.match(/var url\s*=\s*['"](.*?)['"]/)?.[1] ?? null,

  html => html.match(/window\.location(?:\.href)?\s*=\s*['"](.*?)['"]/)?.[1] ?? null,

  html => html.match(/location\.replace\(['"](.*?)['"]\)/)?.[1] ?? null,

  html => html.match(/<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["']?\d+;\s*url=(.*?)["']/i)?.[1] ?? null,

  html => html.match(/document\.location(?:\.href)?\s*=\s*['"](.*?)['"]/)?.[1] ?? null,

  html => html.match(/location\.href\s*=\s*['"](.*?)['"]/)?.[1] ?? null,

  html => html.match(/location\.assign\(['"](.*?)['"]\)/)?.[1] ?? null,

  html => html.match(/window\.open\(['"](.*?)['"]/)?.[1] ?? null,

  html => html.match(/data-(?:url|href|link)\s*=\s*['"](.*?)['"]/)?.[1] ?? null,

  (html) => {
    const m = html.match(/<iframe[^>]+src\s*=\s*['"](.*?)['"]/);
    if (m?.[1] && (m[1].includes('hubcloud') || m[1].includes('gamerxyt'))) return m[1];
    return null;
  },

  (html) => {
    const m = html.match(/var\s+\w+\s*=\s*['"]([^'"]*(?:hubcloud|gamerxyt|hubdrive|hubcdn)[^'"]*)['"]/);
    return m?.[1] ?? null;
  },

  (html) => {
    const m = html.match(/https?:\/\/(?:hubcloud\.[a-z.]+|hubdrive\.[a-z.]+|gamerxyt\.com|hubcdn)[^\s'"<>)]+/);
    return m?.[0] ?? null;
  },
];

// ─── JS href-override patching ─────────────────────────────────────────
// HubCloud worker pages (2025+) hide the REAL download href behind a tiny
// inline script: the static <a href> points at a dead DMCA honeypot file and
// a script swaps in the live URL before the user clicks:
//   <a id="pxl-1" href="https://pixeldrain.dev/u/DEADID">Download [PixelServer : 2]</a>
//   <script> var pxl = "https://pixeldrain.dev/u/LIVEID";
//            document.getElementById("pxl-1").href = pxl; </script>
// Server-side parsing saw the dead href. applyJsHrefOverrides() rewrites the
// anchor hrefs with their scripted values so every downstream category
// extractor sees the real links. Conservative: no script → HTML unchanged.

export function applyJsHrefOverrides(html) {
  if (!html || !html.includes('getElementById')) return html;

  // 1. Collect simple string assignments: var name = "url" (single/double quotes)
  const varMap = new Map();
  for (const m of html.matchAll(/var\s+(\w+)\s*=\s*(["'])([^"'"<>]{8,}?)\2/g)) {
    varMap.set(m[1], m[3]);
  }

  // 2. Collect getElementById("id").href = "literal" | varName
  const idToUrl = new Map();
  for (const m of html.matchAll(/document\.getElementById\((["'])([^"']+)\1\)\.href\s*=\s*(?:["']([^"'"<>]+)["']|([\w$]+))/g)) {
    const id = m[2];
    const value = m[3] ?? varMap.get(m[4]);
    if (value && /^https?:\/\/|^\//.test(value)) idToUrl.set(id, value);
  }
  if (idToUrl.size === 0) return html;

  // 3. Rewrite the matching anchor's href (id attribute may precede or follow href)
  let out = html;
  for (const [id, url] of idToUrl) {
    const anchorRe = new RegExp(`<a\\b[^>]*\\bid=["']${id}["'][^>]*>`);
    const anchorMatch = out.match(anchorRe);
    if (!anchorMatch) continue;
    const patched = anchorMatch[0].replace(/(\shref=)(["'])[^"']*\2/i, `$1$2${url}$2`);
    if (patched !== anchorMatch[0]) out = out.replace(anchorMatch[0], patched);
  }
  return out;
}

export class HubCloud extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'hubcloud';
    this.label = 'HubCloud';
    // Task 98: cacheVersion 13 → 14 — 10Gbps cards now ship the resolved
    // final direct URL instead of the raw pixel.hubcloud.* page URL.
    // Task 199: 14 → 15 — 10Gbps google-finals demoted to non-seekable
    // (200-full linear + 5xx/502-on-expired-ticket class); the same-bytes
    // dedupe now drops them in favor of their seekable FSL/FSLv2 siblings.
    // Task 207: 15 → 16 — the 'Download File' category can land DIRECTLY on
    // a googleusercontent final (no pixel chain); those now get the same
    // range-proxy + honest-noSeek handling as the 10Gbps class.
    // Task 150: 16 → 17 — 4khdhub-family Download/FSL cards now ship /dl
    // play-time resolver URLs; bump invalidates cached extractor results
    // carrying the old raw-token card shape.
    this.cacheVersion = 17;
    // TTL = HUBCLOUD_CACHE_TTL (90s, src/utils/hub.js): workers.dev token
    // finals measure 206 → 403 within ~2min (Task 92 flap, Task 150
    // re-confirmation) — a longer cache serves dead URLs to the player.
    this.ttl = HUBCLOUD_CACHE_TTL;
  }

  supports(_ctx, url) {
    return /hubcloud/.test(url.hostname);
  }

  async extractInternal(ctx, url, meta) {
    // Task 41 (OOM fix): belt-and-suspenders — if a caller hands us a DIRECT
    // FILE URL (r2.dev / media extension), there is no redirect page to
    // parse. Fetching it as text would buffer the whole video in memory.
    // Ship it as a direct card instead (same card the delegation would have
    // produced, minus the fatal file-as-text download).
    if (isDirectFileUrl(url)) {
      const hls = /\.m3u8$/i.test(url.pathname);
      return [{
        url,
        format: hls ? Format.hls : Format.mp4,
        meta: { ...meta, extractorId: 'hubcloud_directfile' },
        label: 'HubCloud (Direct)',
        seekable: !hls,
      }];
    }
    const headers = { Referer: meta.referer ?? url.href };

    const redirectHtml = await this.fetcher.text(ctx, url, { headers });
    const rawRedirectUrl = this.extractRedirectUrl(redirectHtml);
    if (!rawRedirectUrl) {
      // r19 audit fix: silent [] → diagnosable warn (the page shape changed
      // upstream class used to be invisible).
      this.logger?.warn?.(`ubcloud] no redirect URL found in page ${url.href.slice(0, 90)} — returning []`);
      return [];
    }

    const redirectUrl = rawRedirectUrl.startsWith('http') ? rawRedirectUrl : `${url.origin}${rawRedirectUrl}`;

    const cookieName = this.extractCookieName(redirectHtml);
    if (cookieName) {
      this.fetcher.setCookie(redirectUrl, `${cookieName}=s4t`);
    }

    let linksHtml = await this.fetcher.text(ctx, new URL(redirectUrl), { headers: { Referer: url.href } });
    linksHtml = applyJsHrefOverrides(linksHtml);
    let $ = cheerio.load(linksHtml);

    if (!this.hasValidDownloadContent($)) {
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));

      const retryHtml = await this.fetcher.text(ctx, url, { headers });
      const rawRetryRedirectUrl = this.extractRedirectUrl(retryHtml);
      if (rawRetryRedirectUrl) {
        const retryRedirectUrl = rawRetryRedirectUrl.startsWith('http') ? rawRetryRedirectUrl : `${url.origin}${rawRetryRedirectUrl}`;
        const retryCookieName = this.extractCookieName(retryHtml);
        if (retryCookieName) {
          this.fetcher.setCookie(retryRedirectUrl, `${retryCookieName}=s4t`);
        }
        linksHtml = await this.fetcher.text(ctx, new URL(retryRedirectUrl), { headers: { Referer: url.href } });
        linksHtml = applyJsHrefOverrides(linksHtml);
        $ = cheerio.load(linksHtml);
      }

      if (!this.hasValidDownloadContent($)) {
        // r19 audit fix: silent [] → diagnosable warn.
        this.logger?.warn?.(`ubcloud] invalid content after retry for ${url.href.slice(0, 90)} — returning []`);
        return [];
      }
    }

    const title = $('title').text().trim();
    const countryCodes = [...new Set([...meta.countryCodes ?? [], ...findCountryCodes(title)])];
    const height = meta.height ?? findHeight(title);
    const fileSize = bytes.parse($('#size').text());

    const allLinks = $('a').toArray();
    const matchedIndices = new Set();

    // Task 285 r14 (user: "fix 4khdhub is not working"): the per-category
    // awaits inside the old loop were SEQUENTIAL — one hubcloud drive page
    // paid PixelServer's HEAD + the 10Gbps chain walk + the Download validate
    // (with its built-in 2.5s flap-retry delay) + the seek probes
    // back-to-back: 6-10s PER LINK, ×4-6 links per 4khdhub/hdhub4u/uhdmovies
    // card set. Under merged 0.1-CPU contention that chain blew straight
    // through the user's load-timeout budget — cold production responses
    // shipped with 0-1 of the 4-6 available hub cards (measured: Inception
    // and Breaking Bad cold = zero 4KHDHub cards; warm re-run = 4-5) while
    // the same source isolated answered in 2-3.5s. Restructure
    // (behavior-preserving):
    //   Phase 1 (sync) — the DOM walk below collects JOBS: category-match
    //     priority, matchedIndices booking and the sync URL math
    //     (PixelServer api/user pair, transformUrl, googleDirect range-proxy
    //     wrap) are pure DOM/string work and stay in walk order.
    //   Phase 2 (parallel) — every job's AWAIT work (HEAD probe, pixel
    //     chain, liveness gate, seek probe) runs through Promise.all:
    //     per-link cost drops from Σ(categories) to max(categories), and
    //     the hub-family card set lands well inside the budget.
    //   Phase 3 — the identical seekable/dedupe filter as before. Card order
    //     is preserved (jobs keep category-major order; StreamResolver
    //     re-sorts by height/bytes/priority anyway).
    const jobs = [];
    const baseEntryMeta = () => ({
      // Task 118: NEVER clobber a source-set meta.title with the raw page
      // <title> (the release filename with DV/HEVC tags — the user's "full
      // titles with dv hevc" report). The page title stays reachable as
      // meta.releaseName.
      ...(title && title !== meta.title ? { releaseName: title } : {}),
      ...(title && !meta.title ? { title } : {}),
      bytes: fileSize,
      countryCodes,
      height,
    });

    for (const category of SERVER_CATEGORIES) {
      for (const [i, el] of allLinks.entries()) {
        if (matchedIndices.has(i)) continue;

        const text = $(el).text();
        const href = $(el).attr('href');

        if (!href || href.toLowerCase().includes('.zip')) continue;

        if (text.includes(category.buttonIncludes) && (category.buttonExcludes === '' || !text.includes(category.buttonExcludes))) {
          matchedIndices.add(i);

          if (category.buttonIncludes === 'PixelServer') {
            let userUrl, apiUrl;
            try {
              userUrl = new URL(href.replace('/api/file/', '/u/'));
              apiUrl = new URL(userUrl.href.replace('/u/', '/api/file/'));
            } catch {
              continue; // malformed href — the old try/catch skipped it too
            }
            jobs.push({ kind: 'pixelServer', category, apiUrl, userUrl, referer: userUrl.href });
          } else {
            // Apply URL transform if the category has one (e.g. PixelDrain
            // converts /u/{id} viewer page → /api/file/{id})
            const finalUrl = category.transformUrl ? category.transformUrl(href) : href;
            let emittedUrl = finalUrl;
            // Task 207: the 'Download File' button can land DIRECTLY on a
            // googleusercontent final (no pixel chain — surfaced by the
            // Task 183/199 wiring battery: "4KHDHub · HubCloud (Download)"
            // cards shipping raw google URLs, seekable-claimed). Same
            // linear-200 + expired-ticket-502 class as the 10Gbps one →
            // same handling: /range-proxy wrap + honest meta.noSeek so the
            // same-bytes dedupe can drop it for a seekable FSL/FSLv2
            // sibling, and the liveness gate is skipped (google hard-stalls
            // datacenter Range probes, Task 62).
            let googleDirect = false;
            if (!category.resolvePixelChain && /googleusercontent\.com|googlevideo\.com/i.test(new URL(emittedUrl, url.href).hostname)) {
              const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
              proxyUrl.searchParams.set('url', emittedUrl);
              emittedUrl = proxyUrl.href;
              googleDirect = true;
            }
            jobs.push({ kind: 'button', category, finalUrl, emittedUrl, googleDirect, referer: meta.referer ?? url.href });
          }
        }
      }
    }

    const runJob = async (job) => {
      const { category } = job;
      if (job.kind === 'pixelServer') {
        // Task 92: no ?download param — pixeldrain answers
        // Content-Disposition: attachment with it (download semantics) and
        // inline without it.
        try {
          await this.fetcher.head(ctx, job.apiUrl, { headers: { Referer: job.referer } });
        } catch {
          // r19 audit fix: silent card drop → diagnosable warn (the 10Gbps
          // path already logs; this was the blind one).
          this.logger?.warn?.(`ubcloud] PixelServer HEAD failed — dropping card ${String(job.apiUrl).slice(0, 90)}`);
          return null; // PixelServer link is dead — skip it
        }
        return {
          url: job.apiUrl,
          format: Format.unknown,
          ttl: HUBCLOUD_CACHE_TTL,
          label: category.label,
          meta: { ...meta, ...baseEntryMeta(), extractorId: category.extractorId },
          requestHeaders: { Referer: job.referer },
        };
      }
      // kind === 'button'
      const { finalUrl, googleDirect } = job;
      let emittedUrl = job.emittedUrl;
      // Task 98: 10Gbps / pixel-chain class — resolve the 302 chain to the
      // FINAL direct file URL before emitting the card (see the
      // SERVER_CATEGORIES note). googleusercontent finals get the
      // /range-proxy wrap (HubExtractor 'HubCloud (CDN)' convention); other
      // direct finals ship as-is. Resolution failure = skip (the
      // unresolvable pixel page was dropped by the resolver filter anyway —
      // this path only ever ADDS cards).
      if (category.resolvePixelChain) {
        const resolved = await this.resolvePixelChain(finalUrl);
        if (!resolved) {
          this.logger.warn(`[hubcloud] 10Gbps pixel chain unresolved — skipping: ${String(finalUrl).slice(0, 90)}`);
          return null;
        }
        if (/googleusercontent\.com/i.test(new URL(resolved).hostname)) {
          // google-family: hard-stalls datacenter egress — ship the
          // /range-proxy 302-to-direct form (Task 62 semantics; the Task 96
          // SeekGate auto-upgrades it if google honors Range).
          const proxyUrl = new URL('/range-proxy', ctx.hostUrl);
          proxyUrl.searchParams.set('url', resolved);
          emittedUrl = proxyUrl.href;
        } else {
          emittedUrl = resolved;
        }
      }
      // Task 92: liveness gate for download-class URLs (workers.dev token
      // files that flap 206↔403). Range-GET the URL with its Referer; one
      // flap-tolerant retry after a short delay; drop on persistent 4xx/5xx
      // so the user never sees a dead "can't play" card.
      // Task 207: google-direct finals skip the gate (hard-stall class).
      if (category.validate && !googleDirect) {
        const ok = await this.validateStreamUrl(finalUrl, job.referer);
        if (!ok) {
          this.logger.warn(`[hubcloud] dropping dead Download URL: ${String(finalUrl).slice(0, 90)}`);
          return null;
        }
      }
      // Task 98: the pixel chain is resolved server-side, so the liveness
      // gate above must probe the FINAL url, not the (never shipped) pixel
      // page. For range-proxy-wrapped google finals the gate is skipped
      // entirely — google hard-stalls datacenter Range probes (Task 62) and
      // the fresh-per-resolve token makes a confirmed 404 rare; the
      // /range-proxy 302 form is the proven playable shape. Sanity-guard.
      if (category.validate && !category.resolvePixelChain && !googleDirect && emittedUrl !== finalUrl) {
        const ok = await this.validateStreamUrl(emittedUrl, job.referer);
        if (!ok) {
          this.logger.warn(`[hubcloud] dropping dead Download URL (resolved): ${String(emittedUrl).slice(0, 90)}`);
          return null;
        }
      }
      // Task 150: 4khdhub + fourkhdhubone's hubcloud finals are short-lived
      // token URLs (measured 206 → 403 within ~2min — Task 92 flap,
      // re-confirmed; videasy-class token drift hit the same family).
      // Stremio caches /stream responses client-side without a bound, so
      // list→play delay plays a dead token → the user-reported
      // "[ffmpeg] HTTP error 403 Forbidden". Wrap these cards in the STABLE
      // /dl play-time resolver: at play, /dl re-walks THIS drive link fresh
      // (button classes re-enumerated, probes pick a live final) and 302s
      // the player. Other hub-family sources keep the direct finals (scoped
      // by sourceId — zero blast radius). The 10Gbps/googleDirect classes
      // are excluded: google finals are stable and already range-proxied.
      const TOKEN_CLASS = category.extractorId === 'hubcloud_direct'
        || category.extractorId === 'hubcloud_fsl'
        || category.extractorId === 'hubcloud_fslv2';
      const cardUrl = (TOKEN_CLASS && !googleDirect && /^(4khdhub|fourkhdhubone)$/.test(String(meta.sourceId || '')))
        ? new URL(`/dl/${encodeDl({ r: 'hub', u: url.href })}`, ctx.hostUrl)
        : new URL(emittedUrl);
      const entry = {
        url: cardUrl,
        // Task 98: google-family range-proxy cards use Format.mp4
        // (HubExtractor CDN convention); unknown keeps the sniffer path.
        format: emittedUrl !== finalUrl && /\/range-proxy\?/.test(emittedUrl) ? Format.mp4 : Format.unknown,
        ttl: HUBCLOUD_CACHE_TTL,
        label: category.label,
        meta: {
          ...meta,
          ...baseEntryMeta(),
          // Task 207: google-direct finals ship honestly non-seekable
          ...(googleDirect ? { noSeek: true } : {}),
          extractorId: category.extractorId,
        },
      };
      // Task 123 (hubcloud seek polish): non-seekable categories (PDL class)
      // were statically flagged noSeek even when their host actually supports
      // Range — probe it once (host-cached) and flip the card to a fully
      // seekable one when the host answers 206 — which also lets the
      // same-bytes dedupe below treat them as their file's seekable sibling.
      // Task 199: for resolvePixelChain cards the probe must target the
      // RESOLVED final, not finalUrl — finalUrl is still the raw
      // pixel.hubcloud.ist HTML page here, whose answer says nothing about
      // the final host's Range support. google-family finals skip the probe
      // entirely (measured 200-full linear, Task 183; a datacenter probe
      // would hard-stall, Task 62) and are labeled noSeek honestly;
      // non-google finals (hubcloud may serve other backends) are probed on
      // the resolved URL and flipped to dynamicSeekable when the host
      // answers 206.
      if (!category.seekable) {
        if (category.resolvePixelChain && /\/range-proxy\?/.test(emittedUrl)) {
          entry.meta.noSeek = true;
        } else {
          const probeTarget = category.resolvePixelChain ? emittedUrl : String(finalUrl);
          const canSeek = await this.probeSeekSupport(probeTarget, job.referer);
          if (canSeek) entry.dynamicSeekable = true;
          else entry.meta.noSeek = true;
        }
      }
      return entry;
    };

    const classified = (await Promise.all(jobs.map(runJob))).filter(Boolean);

    const seekableResults = classified.filter(r => LABEL_TO_SEEKABLE.get(r.label) === true || r.dynamicSeekable === true);

    if (seekableResults.length > 0) {
      const hasSeekableForFile = (result) =>
        seekableResults.some(s => s.meta?.bytes === result.meta?.bytes);

      return classified.filter((r) => {
        if (LABEL_TO_SEEKABLE.get(r.label) === true || r.dynamicSeekable === true) return true;
        return !hasSeekableForFile(r);
      });
    }

    return classified;
  }

  // Task 123: Range-capability probe for statically non-seekable classes.
  // bytes=0-0 must answer 206 (or 200 with Accept-Ranges: bytes). Cached per
  // host for 10 min — the verdict is a host property, not a URL property.
  // r19 audit fix: the map is TTL-on-read but never evicted — rotating
  // workers.dev/gamerxyt hosts grew it unboundedly over process life. FIFO
  // cap on set (the Task-189 doctrine).
  static _seekProbeCache = new Map(); // host → { verdict, at }
  static _SEEK_PROBE_CACHE_MAX = 200;
  async probeSeekSupport(urlStr, referer) {
    let host = '';
    try { host = new URL(urlStr).host; } catch { return false; }
    const cache = HubCloud._seekProbeCache;
    const hit = cache.get(host);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.verdict;
    while (cache.size >= HubCloud._SEEK_PROBE_CACHE_MAX) {
      cache.delete(cache.keys().next().value);
    }
    let verdict = false;
    try {
      // Task 337: guarded probe — a private/refused target maps to verdict
      // false (card drops), the same shape as any other probe failure.
      const res = await guardedProbeFetch(urlStr, {
        headers: { ...(referer ? { Referer: referer } : {}), Range: 'bytes=0-0' },
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
      });
      try { res.body?.cancel?.(); } catch { }
      verdict = res.status === 206 || (res.ok && String(res.headers.get('accept-ranges') || '').includes('bytes'));
    } catch { verdict = false; }
    cache.set(host, { verdict, at: Date.now() });
    return verdict;
  }

  /**
   * Task 92: liveness probe for download-class direct-file URLs.
   * Range-GETs the first byte pair (headers only — body cancelled immediately,
   * Task 41 OOM doctrine). These workers.dev token URLs flap: measured live,
   * the same URL answered 206 → 403 (+2min) → 206 (+5min), and some hosts 403
   * the first requests before serving. So: a failed attempt is retried ONCE
   * after a 2s pause (flap tolerance); only a persistent 4xx/5xx or a network
   * failure on both attempts drops the card. Errors (timeouts) are treated as
   * alive — a slow host is better than a missing card, and the probe must not
   * spend more than ~10s per URL worst case.
   */
  async validateStreamUrl(urlStr, referer) {
    let parsed;
    try { parsed = new URL(urlStr); } catch { return false; }
    const headers = { Referer: referer ?? parsed.href };
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        // Task 337: guarded probe. An EGRESS_PRIVATE refusal is a VERDICT
        // (the URL is private-shaped — the card must not ship), not egress
        // flakiness, so it exits the alive-preserving catch below as false.
        const res = await guardedProbeFetch(parsed.href, {
          headers: { ...headers, Range: 'bytes=0-1' },
          redirect: 'follow',
          signal: AbortSignal.timeout(6000),
        });
        try { res.body?.cancel?.(); } catch {}
        if (res.status < 400 || res.status === 416) return true;
        if (res.status >= 400 && attempt === 1) {
          await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
          continue;
        }
        return false;
      } catch (e) {
        if (e?.code === 'EGRESS_PRIVATE') return false;
        // network error / timeout — treat as alive (do not drop on our own
        // egress flakiness); only upstream CONFIRMED 4xx/5xx answers kill cards
        return true;
      }
    }
    return false;
  }

  /**
   * Task 98: resolve the 10Gbps pixel redirect chain to the FINAL direct file
   * URL. Measured live chain:
   *   pixel.hubcloud.ist/?id=<hex>            → 302
   *   pixel.<rand>.workers.dev/?id=<hex>      → 302
   *   gamerxyt.com/dl.php?link=<DIRECT-URL>   (link param IS the final file:
   *                                            video-downloads.googleusercontent.com)
   * Design: redirect:'manual' walk (max 5 hops, 8s timeout each, bodies
   * cancelled immediately — Task 41 OOM doctrine). At every hop the Location
   * is checked for the dl.php?link= fast path. If a 200 HTML page is met
   * instead (chain shape drift), a 64KB-capped body read goes through the
   * same REDIRECT_STRATEGIES used for drive pages. Returns the final URL
   * string, or null (caller skips the card — the raw pixel page was dropped
   * by the StreamResolver filter anyway, so this path only ever ADDS cards).
   */
  async resolvePixelChain(urlStr) {
    let current = urlStr;
    try {
      for (let hop = 0; hop < 5; hop++) {
        // Task 337: per-hop egress policy (the resolvePixelChainLite parity
        // bar) — the adopted Location and the dl.php?link= fast path are both
        // UPSTREAM-CHOSEN values and are validated before use.
        let parsed;
        try { parsed = new URL(current); } catch { return null; }
        if (!isPublicHttpUrl(parsed)) return null;
        // dl.php fast path — the link param is the final direct URL (raw or
        // encoded both parse correctly via searchParams)
        if (parsed.pathname === '/dl.php') {
          const link = parsed.searchParams.get('link');
          if (link && /^https?:\/\//i.test(link)) {
            try { return assertPublicProbeUrl(link); } catch { return null; }
          }
        }
        let res;
        try {
          res = await guardedProbeFetch(parsed.href, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', Referer: 'https://gamerxyt.com/' },
            redirect: 'manual',
            signal: AbortSignal.timeout(8000),
          });
        } catch { return null; } // our-vantage network flake / egress refusal — skip
        try { res.body?.cancel?.(); } catch {}
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          let next;
          try { next = new URL(loc, parsed); } catch { return null; }
          if (!isPublicHttpUrl(next)) return null;
          current = next.href;
          continue;
        }
        if (res.status === 200) {
          // Shape drift guard: capped HTML read → reuse the drive-page
          // redirect strategies (var url= / meta refresh / location.href …)
          let html = '';
          try {
            if (res.body) {
              const reader = res.body.getReader();
              let got = 0;
              while (got < 65536) {
                const { done, value } = await reader.read();
                if (done) break;
                html += Buffer.from(value).toString('latin1', 0, Math.min(value.length, 65536 - got));
                got += value.length;
              }
              try { await reader.cancel(); } catch {}
            }
          } catch {}
          const hit = this.extractRedirectUrl(html);
          return hit && /^https?:\/\//i.test(hit) ? hit : null;
        }
        return null; // 403/404/500 … — chain dead (documented worker 500 class)
      }
    } catch { return null; }
    return null;
  }

  extractRedirectUrl(html) {
    for (let i = 0; i < REDIRECT_STRATEGIES.length; i++) {
      const strategy = REDIRECT_STRATEGIES[i];
      const result = strategy(html);
      if (result) {
        if (i === REDIRECT_STRATEGIES.length - 1) {
          this.logger.warn(`Brute-force URL extraction used — redirect strategy array may need updating. Extracted: ${result}`);
        }
        return result;
      }
    }
    return null;
  }

  extractCookieName(html) {
    const cookieMatch = html.match(/stck\(\s*['"](\w+)['"]\s*,/);
    return cookieMatch ? cookieMatch[1] : null;
  }

  hasValidDownloadContent($) {
    if ($('#size').length > 0 || $('a:contains("FSL")').length > 0 || $('a:contains("PixelServer")').length > 0) {
      return true;
    }

    const extendedSelectors = [
      'a#download',
      'a[href*="hubcloud.php"]',
      'a[href*="gamerxyt.com"]',
      'a[href*="hubcloud.one"]',
      'a[href*="workers.dev"]',
      'a[href*="hubcdn"]',
      '.download-btn',
      'a[href*="download"]',
      'a.btn.btn-primary',
      '.btn-success',
      '.btn-danger',
    ];
    for (const selector of extendedSelectors) {
      if ($(selector).length > 0) {
        return true;
      }
    }

    return false;
  }
}
