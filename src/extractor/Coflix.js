// src/extractor/Coflix.js
// Task 181 (wave 3): coflix.upn.one extractor — Movix delivery.
//
// FULL PROTOCOL RE, live-measured (Task 181):
//   - Movix emits https://coflix.upn.one/#<hash> links. The SPA bundle
//     (assets/index-*.js) reads location.hash and drives a 3-endpoint API,
//     all behind the SAME AES-CBC envelope:
//       KEY  = Z(): derived from location.protocol + 'ᵟ'(U+1D5F) charcode
//                digits + a "3579" literal — deterministic, 16 bytes.
//                Live-derived: "kiemtienmua911ca" (step-traced + verified).
//       IV   = J(): derived from protocol "//" + hash's first char ('#')
//                → CONSTANT "1234567890oiuytr" (16 bytes, verified).
//       flow: fetch → hex body → AES-CBC decrypt → JSON.parse.
//   - Endpoints (deobfuscated from the bundle):
//       GET /api/v1/info?id=<hash>      → ad/player config (decrypted ✓ live)
//       GET /api/v1/video?id=<hash>&w=<screenW>&h=<screenH>&r=<refHost>
//                                       → the video source envelope
//       GET /api/v1/download?id=<hash>&w=&h=&r= → download-page envelope
//       GET /api/v1/player?t=<token>    → {k, kx} segment-auth pair
//   - UPSTREAM-DEAD CLASS (measured): every Movix-provided hash (3/3 titles:
//     5fu6uu/6lqncl/6sqbk8) answers 404 {"message":"Video not found or
//     deleted"} — the info endpoint keeps serving its hash-independent ad
//     config, so DEAD ids are indistinguishable at the info tier. The
//     extractor implements the full chain so revived ids deliver with zero
//     code change; source fields are parsed generically (url/source/file/
//     sources + master.m3u8 literals) because no live envelope exists to
//     pin the exact shape. Everything unknown degrades honest NotFound.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
// Task 390 (audit-cf-run1: got-tier Coflix.js): entry+final-hop egress policy on scraper rungs
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const COFLIX_HOST_RE = /(^|\.)coflix\.upn\.one$/i;
// Live-derived constants (Task 181 step-trace; see file header)
const AES_KEY = 'kiemtienmua911ca';
const AES_IV = '1234567890oiuytr';
const PAGE_TTL = 30 * 60 * 1000;

function hexToBytes(hex) {
  const out = [];
  const clean = String(hex).trim();
  for (let i = 0; i + 1 < clean.length; i += 2) out.push(parseInt(clean.substr(i, 2), 16));
  return new Uint8Array(out);
}

async function decryptEnvelope(hex) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(AES_KEY),
    { name: 'AES-CBC' },
    true,
    ['decrypt'],
  );
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: new TextEncoder().encode(AES_IV) },
    key,
    hexToBytes(hex),
  );
  return new TextDecoder().decode(pt);
}

// Pull the first playable URL out of a decrypted envelope of unknown shape.
function pickSource(data) {
  if (!data || typeof data !== 'object') return null;
  const candidates = [];
  const push = (v) => {
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) candidates.push(v);
  };
  for (const key of ['url', 'source', 'file', 'play_url', 'playUrl', 'stream', 'master']) {
    push(data[key]);
  }
  if (Array.isArray(data.sources)) {
    for (const s of data.sources) {
      if (typeof s === 'string') push(s);
      else if (s && typeof s === 'object') push(s.url || s.file || s.src);
    }
  }
  if (typeof data.source === 'object' && data.source) push(data.source.url || data.source.file);
  if (!candidates.length) {
    // last resort: scan serialized JSON for m3u8/mp4 literals
    const flat = JSON.stringify(data);
    const m = flat.match(/https?:\\?\/\\?\/[^"']+\.m3u8[^"']*/i) || flat.match(/https?:\\?\/\\?\/[^"']+\.mp4[^"']*/i);
    if (m) candidates.push(m[0].replace(/\\\//g, '/'));
  }
  return candidates[0] || null;
}

export class Coflix extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'coflix';
    this.label = 'Coflix';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    // The video id lives in the FRAGMENT (#<hash>) — Movix's link shape.
    return COFLIX_HOST_RE.test(url.hostname) && url.hash && url.hash.length > 2;
  }

  async extractInternal(ctx, url, meta) {
    const { gotScraping } = await import('got-scraping');
    const hash = url.hash.replace(/^#/, '').split('&')[0];
    if (!hash) throw new NotFoundError('coflix: no hash id');

    let refHost = '';
    try {
      refHost = meta?.referer ? new URL(meta.referer).hostname.replace(/^www\./, '') : '';
    } catch { /* task180 convention: malformed network-derived data degrades */ }

    let res;
    try {
      const apiUrl = `https://${url.hostname}/api/v1/video?id=${encodeURIComponent(hash)}&w=1920&h=1080&r=${encodeURIComponent(refHost)}`;
      assertPublicProbeEntry(apiUrl); // hostname rides the card URL — refusal → NotFoundError (honest drop)
      res = await gotScraping.get(
        apiUrl,
        {
          headers: {
            'User-Agent': BROWSER_UA,
            Referer: url.origin + '/',
            Accept: 'application/json, text/plain, */*',
          },
          timeout: { request: 15000 },
          throwHttpErrors: false,
          http2: false,
        },
      );
      assertPublicFinalHopUrl(res && res.url);
    } catch {
      throw new NotFoundError('coflix: api unreachable');
    }
    const body = (res.body || '').trim();
    if (res.statusCode >= 400) {
      // Plain-JSON error tier (measured: {"message":"Video not found or deleted"})
      throw new NotFoundError(`coflix: video ${res.statusCode} (upstream-dead id)`);
    }
    if (!/^[0-9a-f]+$/i.test(body.slice(0, 64))) {
      throw new NotFoundError('coflix: unexpected envelope (not hex)');
    }

    let data;
    try {
      data = JSON.parse(await decryptEnvelope(body));
    } catch {
      throw new NotFoundError('coflix: envelope decrypt failed');
    }

    const src = pickSource(data);
    if (!src) throw new NotFoundError('coflix: no playable source in envelope');

    const format = /\.m3u8/i.test(src) ? Format.hls : Format.mp4;
    if (format === Format.hls) {
      // HLS needs segment auth (k/kx flow) — ride the addon proxy with the
      // site referer so the whole playlist tree authenticates.
      const proxyUrl = new URL('/proxy', ctx.hostUrl);
      proxyUrl.searchParams.set('url', src);
      proxyUrl.searchParams.set('referer', url.origin + '/');
      proxyUrl.searchParams.set('hls', '1');
      return [{ url: proxyUrl, format, meta: { ...meta } }];
    }
    return [{
      url: new URL(src),
      format,
      meta: { ...meta },
      requestHeaders: { 'User-Agent': BROWSER_UA, Referer: url.origin + '/' },
    }];
  }
}
