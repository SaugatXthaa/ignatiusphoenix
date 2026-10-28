// src/extractor/Megaplay.js
// Megaplay + VidTube embed pages — anime HLS via the getSourcesNew API.
//
// Used by:
//   - Anikoto source (anikototv.com) — megaplay.buzz/stream/s-2/{id}/{sub|dub}
//   - StreamXTV source (streamxtv.tech) — megaplay.buzz/stream/ani/{alId}/{ep}/{sub|dub}
//   - 2Dhive source (2dhive.com) — megaplay.buzz/stream/mal/{malId}/{ep}/{sub|dub}
//   - AllWish source (all-wish.me) — megaplay.buzz/stream/s-1/{token}
//   - AniDoor source (anidoor.me) — megaplay.buzz/stream/ani/{alId}/{ep}/{sub|dub}
//
// Flow (verified live 2026-09):
//   1. Fetch the embed page (needs Referer: <upstream-site>)
//   2. Extract data-id from #megaplay-player div
//   3. GET https://megaplay.buzz/stream/getSourcesNew?id={data-id}
//      with X-Requested-With: XMLHttpRequest
//      → response NOW returns { tracks, t, intro, outro, server, enc } where
//        `enc` decrypts (AES-256-CBC, key/IV from the site's own player JS) to
//        { file: "<master.m3u8>" } — handled by megaplay_decrypt.cjs
//   4. Task 143 re-measurement of the m3u8 CDN (fetch.nexabloom.top /
//      *.vyrnex.top): Cloudflare now PASSES got-scraping requests that carry
//      `Referer: https://megaplay.buzz/` — from datacenter IPs too (the
//      historic "hard-403s DATACENTER IPs" behavior is gone: bare and
//      UA-only fetches still 403, but Referer alone unlocks 200). The server
//      can therefore fetch the whole tree → cards route through /proxy with
//      the Referer riding on every rewritten child URL. This is also the ONLY
//      cross-platform contract: direct cards depended on the PLAYER sending
//      behaviorHints.proxyHeaders, which iOS Stremio does not do (measured
//      production evidence: device mpv got `HTTP error 403` on a direct
//      master.m3u8).
//   5. Task 143 fail-honest tree validation: the CDN family rotates segment
//      hosts (observed: fetch.nexabloom.top master + gvb95.crystaldrift.shop
//      segments) and the segment backend can die INDEPENDENTLY of the master
//      (measured: master 200, variant 200, every segment 404/timeout for
//      hours). Shipping a validated-master card whose segments 404 produced
//      the user's "playback error" wall. Validation now walks the FULL tree —
//      master → first variant → first segment (Range-bounded) — and a card
//      only ships when every level answers right now. Zero playable URLs
//      beats a dead card.
//   6. Subtitle tracks ship through /proxy as well (device subtitle fetches
//      carry no custom headers; direct VTT with a Referer gate 403s on iOS).

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';
import { decryptMegaplayEnc } from '../nuvio/megaplay_decrypt.cjs';
// Task 390 (audit-cf-run1: got-tier Megaplay.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

// Hosts that use the megaplay.buzz player backend
const MEGAPLAY_HOSTS = [
  'megaplay.buzz',
  'megaplay-1.buzz',
  'vidtube.site',
];

// Hostname suffix match (for subdomains)
const MEGAPLAY_SUFFIXES = [
  '.megaplay.buzz',
  '.vidtube.site',
];

// The m3u8 CDN family (referers other than megaplay.buzz 403 — measured:
// anidoor.me referer → CF 403 while megaplay.buzz referer → 200)
const MP_CDN_REFERER = 'https://megaplay.buzz/';

function isMegaplay(url) {
  if (MEGAPLAY_HOSTS.includes(url.hostname)) return true;
  return MEGAPLAY_SUFFIXES.some(suffix => url.hostname.endsWith(suffix));
}

// Infer the upstream anime site Referer from the URL path
function inferUpstreamReferer(url) {
  // megaplay.buzz/stream/ani/{alId}/{ep}/{subDub} → anidoor.me / streamxtv.tech
  // We use anidoor.me by default (it's the most generic upstream)
  if (url.pathname.includes('/stream/ani/')) return 'https://anidoor.me/';
  // megaplay.buzz/stream/mal/{malId}/{ep}/{subDub} → 2dhive.com
  if (url.pathname.includes('/stream/mal/')) return 'https://2dhive.com/';
  // megaplay.buzz/stream/s-1/{token} → all-wish.me
  if (url.pathname.includes('/stream/s-1/')) return 'https://all-wish.me/';
  // megaplay.buzz/stream/s-2/... or s-5/... → an!koto (default). Task 250:
  // the platform's current domain is anikototv.com (anikoto.cz CF-challenges
  // server fetches) — measured: the embed page + getSourcesNew accept it.
  return 'https://anikototv.com/';
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function gotGet(url, headers = {}) {
  const { gotScraping } = await import('got-scraping');
  assertPublicProbeEntry(url); // refusal propagates to each caller's honest negative (null / [] / ok:false)
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, ...headers },
    timeout: { request: 15000 },
    throwHttpErrors: false,
    followRedirect: true,
  });
  assertPublicFinalHopUrl(res && res.url); // final effective URL after got's internal redirects
  return res;
}

async function gotJson(url, headers = {}) {
  let res;
  try {
    res = await gotGet(url, headers);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') return null; // refusal → no data → fallback step (never re-dial)
    throw e;
  }
  if (res.statusCode !== 200) return null;
  try { return JSON.parse(res.body); } catch { return null; }
}

// Task 143 — walk the HLS tree one level deeper than the master. Every fetch
// is Range-bounded where it matters (segments) so a hostile/large body can
// never buffer a whole file on Render's 512MB tier.
async function fetchText(url, headers) {
  let res;
  try {
    res = await gotGet(url, headers);
  } catch (e) {
    if (e?.code === 'EGRESS_PRIVATE') return null; // refusal → fetch-failed → tree-validation honest drop
    throw e;
  }
  if (res.statusCode >= 400) return null;
  const text = typeof res.body === 'string' ? res.body : res.body.toString();
  return text;
}

function firstChildLine(m3u8Text) {
  const line = String(m3u8Text || '').split('\n').map(l => l.trim())
    .find(l => l && !l.startsWith('#'));
  return line || null;
}

async function validateHlsTree(masterUrl) {
  // Level 1: master
  const masterText = await fetchText(masterUrl, { Referer: MP_CDN_REFERER });
  if (!masterText || !masterText.trimStart().startsWith('#EXTM3U')) {
    return { ok: false, reason: `master ${masterText ? 'not-hls' : 'fetch-failed'}` };
  }
  // Real resolution from the master manifest (never a guess)
  const resMatch = masterText.match(/RESOLUTION=\d+x(\d+)/i);
  const height = resMatch ? parseInt(resMatch[1], 10) : undefined;

  // Level 2: first variant playlist (relative or absolute)
  const variantLine = firstChildLine(masterText);
  if (!variantLine) return { ok: false, reason: 'master has no variant children' };
  let variantUrl;
  try { variantUrl = new URL(variantLine, masterUrl).href; } catch { return { ok: false, reason: 'bad variant url' }; }
  const variantText = await fetchText(variantUrl, { Referer: MP_CDN_REFERER });
  if (!variantText || !variantText.trimStart().startsWith('#EXTM3U')) {
    return { ok: false, reason: `variant ${variantText ? 'not-hls' : 'fetch-failed'}` };
  }

  // Level 3: first segment (bounded read — we only need status + a few bytes)
  const segLine = firstChildLine(variantText);
  if (!segLine) return { ok: false, reason: 'variant has no segment children' };
  let segUrl;
  try { segUrl = new URL(segLine, variantUrl).href; } catch { return { ok: false, reason: 'bad segment url' }; }
  try {
    const { gotScraping } = await import('got-scraping');
    assertPublicProbeEntry(segUrl); // segUrl is upstream-derived (variant child) — refusal → ok:false → card dropped
    const segRes = await gotScraping.get(segUrl, {
      headers: { 'User-Agent': UA, Referer: MP_CDN_REFERER, Range: 'bytes=0-65535' },
      timeout: { request: 15000 },
      throwHttpErrors: false,
      followRedirect: true,
    });
    assertPublicFinalHopUrl(segRes && segRes.url);
    if (segRes.statusCode >= 400) {
      return { ok: false, reason: `segment ${segRes.statusCode}` };
    }
    const bodyLen = (typeof segRes.body === 'string' ? segRes.body : segRes.body.toString()).length;
    if (bodyLen === 0) return { ok: false, reason: 'segment empty' };
  } catch (e) {
    return { ok: false, reason: `segment ${e?.message?.slice(0, 40) || 'fetch-failed'}` };
  }

  return { ok: true, height, masterUrl };
}

export class Megaplay extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'megaplay';
    this.label = 'Megaplay';
    // Task 143: 30min → 3min. Measured: nexabloom two-hash paths 404 within
    // the hour (per-session tokens); a stale card past token death is a
    // guaranteed playback error. 3min matches the AniKage token TTL.
    this.ttl = 3 * 60 * 1000;
  }

  supports(_ctx, url) {
    return isMegaplay(url);
  }

  async extractInternal(ctx, url, meta) {
    const upstreamReferer = inferUpstreamReferer(url);

    // Step 1: Fetch the embed page to extract data-id
    let dataId = null;
    try {
      const res = await gotGet(url.href, { Referer: upstreamReferer });
      // If the page returns 404 or "Not Found", return no streams
      // (some vidtube.site links are expired/dead)
      if (res.statusCode !== 200 || res.body.includes('Page not found') || res.body.includes('Not Found')) {
        return [];
      }
      if (res.statusCode === 200) {
        const match = res.body.match(/data-id="(\d+)"/);
        if (match) dataId = match[1];
      }
    } catch { /* fetch failed — fall through to direct URL extraction */ }

    // Step 2: If we have data-id, call getSourcesNew to get the actual m3u8
    if (dataId) {
      const apiUrl = `https://megaplay.buzz/stream/getSourcesNew?id=${dataId}`;
      const data = await gotJson(apiUrl, {
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': url.href,
        'Accept': 'application/json,text/plain,*/*',
      });

      // 2026-09 API change: the response now carries an encrypted `enc` blob
      // instead of a plaintext sources.file. Decrypt it in place so the
      // existing data?.sources?.file logic below keeps working unchanged.
      if (data && !data.sources && data.enc) {
        const dec = decryptMegaplayEnc(data.enc);
        if (dec && dec.file) data.sources = { file: dec.file };
      }

      if (data?.sources?.file) {
        let m3u8Url;
        try { m3u8Url = new URL(data.sources.file); } catch { m3u8Url = null; }

        if (m3u8Url) {
          // Task 143: validate the FULL tree before the card can ship. When
          // the CDN family's segment backend is dead (observed live for
          // hours: master 200 / variant 200 / segments 404) this returns no
          // card instead of a guaranteed playback error.
          const validation = await validateHlsTree(m3u8Url.href);
          if (!validation.ok) {
            this.logger?.info?.(`Megaplay: tree validation failed (${validation.reason}) — dropping card for ${m3u8Url.hostname}`);
            return [];
          }

          // Route through the addon's /proxy: the server passes CF with the
          // megaplay Referer (measured 2026-09), the proxy rewrites every
          // child URL with the same Referer, and the device never needs to
          // send custom headers (iOS Stremio cannot).
          const proxyUrl = new URL('/proxy', ctx.hostUrl);
          proxyUrl.searchParams.set('url', validation.masterUrl || m3u8Url.href);
          proxyUrl.searchParams.set('referer', MP_CDN_REFERER);

          // Subtitle tracks through /proxy as well — device subtitle fetches
          // carry no custom headers, so a Referer-gated direct VTT 403s.
          const subtitles = (Array.isArray(data.tracks) ? data.tracks : [])
            .filter(t => t && t.file && (t.kind === 'captions' || t.kind === 'subtitles'))
            .map(t => {
              const subProxy = new URL('/proxy', ctx.hostUrl);
              subProxy.searchParams.set('url', t.file);
              subProxy.searchParams.set('referer', MP_CDN_REFERER);
              return {
                id: String(t.label || 'en').slice(0, 8),
                url: subProxy.href,
                lang: t.label || 'en',
              };
            });

          return [{
            url: proxyUrl,
            format: Format.hls,
            label: this.label,
            ...(validation.height && { meta: { ...meta, height: validation.height, ...(subtitles.length > 0 && { subtitles }) } }),
            ...(!validation.height && { meta: { ...meta, ...(subtitles.length > 0 && { subtitles }) } }),
          }];
        }
      }
    }

    // Step 3: Fallback — look for direct m3u8/mp4 URLs in the page HTML
    // (some megaplay mirrors embed stream URLs in inline scripts)
    try {
      const res = await gotGet(url.href, { Referer: upstreamReferer });
      if (res.statusCode === 200) {
        const m3u8Match = res.body.match(/https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*/i);
        const mp4Match = res.body.match(/https?:\/\/[^"'\s<>]+\.mp4[^"'\s<>]*/i);
        const directUrl = m3u8Match?.[0] || mp4Match?.[0];

        if (directUrl) {
          let parsed;
          try { parsed = new URL(directUrl); } catch { parsed = null; }
          if (parsed) {
            const format = parsed.href.includes('.m3u8') ? Format.hls : Format.mp4;

            // Same Task 143 contract: validate m3u8 trees, proxy everything.
            if (format === Format.hls) {
              const validation = await validateHlsTree(parsed.href);
              if (!validation.ok) {
                this.logger?.info?.(`Megaplay: fallback tree validation failed (${validation.reason}) — dropping card`);
                return [];
              }
              const proxyUrl = new URL('/proxy', ctx.hostUrl);
              proxyUrl.searchParams.set('url', parsed.href);
              proxyUrl.searchParams.set('referer', MP_CDN_REFERER);
              return [{
                url: proxyUrl,
                format,
                label: this.label,
                meta: { ...meta },
              }];
            }

            const proxyUrl = new URL('/proxy', ctx.hostUrl);
            proxyUrl.searchParams.set('url', parsed.href);
            proxyUrl.searchParams.set('referer', MP_CDN_REFERER);
            return [{
              url: proxyUrl,
              format,
              label: this.label,
              meta: { ...meta },
            }];
          }
        }
      }
    } catch { /* extraction failed */ }

    // No last-resort page shipping: routing the embed PAGE through /proxy
    // ships an HTML document as a video URL — a guaranteed "[mpv] unrecognized
    // file format" playback error. Zero playable URLs beats a dead card.
    return [];
  }
}
