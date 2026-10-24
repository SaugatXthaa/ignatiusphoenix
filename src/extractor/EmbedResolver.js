// src/extractor/EmbedResolver.js
// Generic embed page resolver — fetches embed pages and extracts direct
// m3u8/mp4 stream URLs from the HTML/JavaScript.
//
// Handles embed URLs from sources that return iframe/embed pages:
//   - vidsrc.to/embed/movie/...
//   - vidsrc.me/embed/movie?tmdb=...
//   - vidsrc-embed.ru/embed/movie/...
//   - player.vidzee.wtf/embed/movie/...
//   - vide0.net/e/...
//   - voe.sx/e/...
//   - mixdrop.ag/e/...
//   - streamtape.com/e/...
//   - dr0pstream.com/embed-...
//
// Strategy:
//   1. Fetch the embed page HTML (with Referer if provided)
//   2. Search for m3u8/mp4 URLs in: script tags, JSON configs, data attributes,
//      window.location redirects, sources: [{file:"..."}] patterns
//   3. If found, return the direct stream URL
//   4. If not found, try fetching JS bundle files referenced in the page
//      and search those for stream URLs
//
// This is a FALLBACK extractor — it runs AFTER all dedicated extractors.
// If a dedicated extractor (Voe, Mixdrop, Streamtape, VidSrc, etc.) already
// handles the URL, this one won't run.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';

// Task 338 (security audit run-11, confirmed-medium EmbedResolver findings):
// the embed-page fetch previously rode gotScraping with followRedirect:true —
//   finding ③: unguarded got redirect hops (a 302 → private target was
//   fetched+scanned with zero policy — got's transport cannot take the
//   injected Fetcher or the undici dispatcher);
//   finding ②: uncapped body BYTES (12s TIME bound measured; gzip 1028x
//   amplification — the cap parity is FETCHER_BODY_CAP, the Fetcher's
//   counting-destroyer ceiling).
// Fix: ONE guardedProbeFetch rung — entry name policy + resolve-and-refuse
// DNS + per-hop connect-time dispatcher on every followed hop + final-hop
// assert (finding ③) — with the body read through boundedProbeText at the
// FETCHER_BODY_CAP parity cap (finding ②). Honest-path note: this drops
// got's http2/JA3 fingerprint on THIS fallback rung only (dedicated
// extractors and the vidsrc chains keep their transports); a CF-challenged
// embed page answers non-200 → [] exactly as before.
let _gp = null;
async function gp() {
  if (!_gp) _gp = import('../utils/guardedProbe.cjs');
  return _gp;
}
// Cap parity with src/utils/Fetcher.js FETCHER_BODY_CAP (12MB).
const EMBED_BODY_CAP = 12 * 1024 * 1024;

// Hosts that this extractor handles (embed/iframe pages that need resolution)
const EMBED_HOSTS = [
  'vidsrc.to',
  'vidsrc.me',
  'vidsrc-embed.ru',
  'player.vidzee.wtf',
  'vide0.net',
  'voe.sx',
  'mixdrop.ag',
  'mixdrop.to',
  'streamtape.com',
  'dr0pstream.com',
  'embed.su',
  '2embed.cc',
  'multiembed.mov',
  'vidsrc.net',
];

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class EmbedResolver extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'embedresolver';
    this.label = 'Embed';
    this.ttl = 1800000; // 30min
  }

  supports(_ctx, url, meta) {
    // Don't match if a sourceId is set that has a dedicated extractor
    // (those are handled by their own extractors first)
    const hostname = url.hostname.toLowerCase();
    return EMBED_HOSTS.some(h => hostname === h || hostname.endsWith('.' + h));
  }

  async extractInternal(ctx, url, meta) {
    const referer = meta?.referer || '';
    const headers = {
      'User-Agent': BROWSER_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      ...(referer && { Referer: referer }),
    };

    try {
      // Step 1: Fetch the embed page (Task 338 ②③: guarded rung + capped body)
      const { guardedProbeFetch, boundedProbeText } = await gp();
      const res = await guardedProbeFetch(url.href, {
        headers,
        redirect: 'follow', // per-hop connect-time validation via the guarded dispatcher
        signal: AbortSignal.timeout(12000),
      });

      if (res.status !== 200 || !res.body) {
        return [];
      }

      const html = await boundedProbeText(res, EMBED_BODY_CAP);
      if (!html) return [];
      const results = [];

      // Pattern 1: sources: [{file:"URL"}]  (JW Player / VideoJS)
      // Task 338 (run-11 ③): adopted URLs are policy-checked before they are
      // returned to callers — a private/attacker-shaped stream URL in the
      // page cannot ship as a card (fail-closed: pattern skipped).
      const { assertPublicProbeUrl } = await gp();
      const sourcesMatch = html.match(/sources:\s*\[\s*\{[^}]*file:\s*['"]([^'"]+)['"][^}]*\}/i);
      if (sourcesMatch?.[1]) {
        try {
          const streamUrl = new URL(assertPublicProbeUrl(sourcesMatch[1]));
          results.push({
            url: streamUrl,
            format: streamUrl.href.includes('.m3u8') ? Format.hls : Format.mp4,
            meta: { ...meta },
            requestHeaders: { Referer: url.origin + '/' },
          });
        } catch {}
      }

      // Pattern 2: hlsUrl, mp4Url, or streamUrl in JSON
      const jsonMatches = html.matchAll(/['"](?:hlsUrl|hls_url|mp4Url|mp4_url|streamUrl|stream_url|fileUrl|file_url|playbackUrl|playback_url)['"]:\s*['"]([^'"]+)['"]/gi);
      for (const m of jsonMatches) {
        if (m[1]?.startsWith('http')) {
          try {
            const streamUrl = new URL(assertPublicProbeUrl(m[1]));
            results.push({
              url: streamUrl,
              format: streamUrl.href.includes('.m3u8') ? Format.hls : Format.mp4,
              meta: { ...meta },
              requestHeaders: { Referer: url.origin + '/' },
            });
          } catch {}
        }
      }

      // Pattern 3: Direct .m3u8 or .mp4 URL anywhere in the page
      const directMatches = html.matchAll(/(https?:\/\/[^'"\s<>]*\.(?:m3u8|mp4)[^'"\s<>]*)/gi);
      const seenUrls = new Set();
      for (const m of directMatches) {
        if (m[1] && !seenUrls.has(m[1]) && !m[1].includes('favicon')) {
          seenUrls.add(m[1]);
          try {
            const streamUrl = new URL(assertPublicProbeUrl(m[1]));
            results.push({
              url: streamUrl,
              format: m[1].includes('.m3u8') ? Format.hls : Format.mp4,
              meta: { ...meta },
              requestHeaders: { Referer: url.origin + '/' },
            });
          } catch {}
        }
      }

      // Pattern 4: Base64-encoded JSON containing stream URL
      // Some embed pages store the config as base64 → JSON with {file: "url"}
      const b64Matches = html.matchAll(/atob\(['"]([A-Za-z0-9+/=]{20,})['"]\)/g);
      for (const m of b64Matches) {
        try {
          const decoded = Buffer.from(m[1], 'base64').toString('utf8');
          const urlMatch = decoded.match(/(https?:\/\/[^'"\s]*\.(?:m3u8|mp4)[^'"\s]*)/i);
          if (urlMatch?.[1] && !seenUrls.has(urlMatch[1])) {
            seenUrls.add(urlMatch[1]);
            const streamUrl = new URL(assertPublicProbeUrl(urlMatch[1]));
            results.push({
              url: streamUrl,
              format: urlMatch[1].includes('.m3u8') ? Format.hls : Format.mp4,
              meta: { ...meta },
              requestHeaders: { Referer: url.origin + '/' },
            });
          }
        } catch {}
      }

      // Pattern 5: window.location redirect to a direct video URL
      const redirectMatch = html.match(/window\.location(?:\.href)?\s*=\s*['"](https?:\/\/[^'"]+\.(?:m3u8|mp4)[^'"]*)['"]/i);
      if (redirectMatch?.[1] && !seenUrls.has(redirectMatch[1])) {
        try {
          const streamUrl = new URL(assertPublicProbeUrl(redirectMatch[1]));
          results.push({
            url: streamUrl,
            format: redirectMatch[1].includes('.m3u8') ? Format.hls : Format.mp4,
            meta: { ...meta },
          });
        } catch {}
      }

      // Deduplicate by URL
      const seen = new Set();
      const unique = results.filter(r => {
        const key = r.url.href;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      return unique;
    } catch (e) {
      // Silent failure — embed resolution is best-effort
      return [];
    }
  }
}
