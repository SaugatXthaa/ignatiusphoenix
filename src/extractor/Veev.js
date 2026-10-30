// src/extractor/Veev.js
// Task 181 (wave 3): veev.to extractor — Movix delivery.
//
// FULL PROTOCOL RE, live-measured (Task 181, Inception h9f6gi2zng1l + 3 more):
//   1. GET /e/<code> (any Referer passes the page — movix.cash measured OK).
//      The page embeds a per-load token: window._vvto["fc"]="<lzw-blob>".
//   2. LZW-decode the fc → the `ch` token. The page's decoder is the classic
//      LZW string decompress (bundle module `R`), reproduced below verbatim.
//   3. GET /dl?op=player_api&cmd=gi&file_code=<code>&r=<random>&ch=<ch>&ie=1
//      → JSON {status:"success", mm, file:{file_status:"OK", dv:[{s,t,sz}],
//      versions:[…], file_name, …}}. `dv` carries the stream; `video_uvi`
//      is a CLIENT-side ad tripwire (irrelevant server-side).
//   4. Each dv field is LZW-compressed, then wrapped through a reversible
//      decode chain L(x, flags): per flag bit — 1 → reverse the string, then
//      always hex-decode → percent-decode bytes → strip the literal
//      "dXRmOA==" (b64 of "utf8"). Flags differ per field; the run-length
//      parser B() over the fc digit-groups yields the per-load pattern, but
//      unicode-decorated fcs break parseInt mid-run, so flags are resolved
//      ADAPTIVELY (validated output wins): src → /^https?:\/\//, type →
//      /^video\//, size → /^\d+$/. Live-measured stable: src [1,0,0],
//      type [1,1], size [1,0,0].
//   5. Result: DIRECT https://s-<pod>.veevcdn.co/<token> MP4 URLs.
//      MEASURED gates: UA REQUIRED (bare curl → 403; any browser UA → 206
//      video/mp4 `ftypisom`), Referer NOT required, Range supported natively
//      (206), token lifetime is SHORT (dead by ~4 min in one measurement).
//      Ship DIRECT + requestHeaders (UA + site referer) so the player's own
//      residential IP plays it — the /proxy hop adds nothing for a UA gate
//      and cannot fix token expiry.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
// Task 390 (audit-cf-run1: got-bare-fetch Veev.js): entry+final-hop egress policy on scraper rungs (final-hop helper from egress-guard.cjs)
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// veev rotates TLDs/brands in the wild (veev.to measured; .tv/.io siblings exist)
const VEEV_HOST_RE = /(^|\.)veev\.(to|tv|io|net|cc)$/i;
const SITE_REFERER = 'https://veev.to/';
const PAGE_TTL = 10 * 60 * 1000; // tokens are short-lived; never cache longer
const LZW_JUNK = 'dXRmOA=='; // b64("utf8") literal the decode chain strips

// Classic LZW string decompress (veev bundle module 0xe export b) — verbatim port.
function lzwDecode(j) {
  const k = (j + '').split('');
  let C = k[0], M = C;
  const U = [C];
  const D = {};
  let y = 256;
  for (let G = 1; G < k.length; G++) {
    const Y = k[G].charCodeAt(0);
    let I;
    if (Y < 256) I = k[G];
    else if (D[Y]) I = D[Y];
    else I = M + C;
    U.push(I);
    C = I.charAt(0);
    D[y] = M + C;
    y++;
    M = I;
  }
  return U.join('');
}

// The bundle's transform chain (module 0xe export d), flags resolved adaptively.
const reverse = (s) => s.split('').reverse().join('');
const hexToBytes = (s) => {
  const out = [];
  for (let d = 0; d < s.length; d += 2) out.push(parseInt(s.substr(d, 2), 16));
  return out;
};
const bytesToText = (b) => {
  let k = '';
  for (let c = 0; c < b.length; ++c) {
    const i = b[c], d = i.toString(16);
    k += i < 0x10 ? '%0' + d : '%' + d;
  }
  return decodeURIComponent(k);
};
function decodeWithFlags(str, flags) {
  let d = str;
  for (let k = 0; k < flags.length; k++) {
    if (flags[k] === 1) d = reverse(d);
    d = bytesToText(hexToBytes(d)).replaceAll(LZW_JUNK, '');
  }
  return d;
}
function resolveField(str, validate) {
  // Every 1..5-length flag sequence — first VALIDATED output wins. The
  // fc-derived pattern breaks on unicode-decorated fcs (measured), so this
  // bounded search is the robust resolver (≤62 attempts, each O(len)).
  for (let n = 1; n <= 5; n++) {
    for (let m = 0; m < 1 << n; m++) {
      const flags = Array.from({ length: n }, (_, i) => (m >> i) & 1);
      try {
        const out = decodeWithFlags(str, flags);
        if (validate(out)) return out;
      } catch { /* invalid combination */ }
    }
  }
  return null;
}

export class Veev extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'veev';
    this.label = 'Veev';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    return VEEV_HOST_RE.test(url.hostname) && /^\/(e|f|d)\//i.test(url.pathname);
  }

  async extractInternal(ctx, url, meta) {
    const { gotScraping } = await import('got-scraping');
    const fileCode = url.pathname.split('/').filter(Boolean).pop() || '';
    if (!fileCode) throw new NotFoundError('veev: no file code in url');

    // 1. embed page → per-load fc token
    let html = '';
    try {
      assertPublicProbeEntry(url.href);
      const res = await gotScraping.get(url.href, {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: meta?.referer && /^https?:\/\//.test(meta.referer) ? meta.referer : SITE_REFERER,
          Accept: 'text/html,*/*',
        },
        timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(res && res.url);
      if (res.statusCode >= 200 && res.statusCode < 300) html = res.body || '';
    } catch { /* honest degrade below */ }
    const fcMatch = html.match(/window\._vvto\[[^\]]*\]\s*=\s*"([^"]+)"/);
    if (!fcMatch?.[1]) throw new NotFoundError('veev: no fc token on page');
    const ch = lzwDecode(fcMatch[1]);

    // 2. gi API → file info with dv payload
    let json;
    try {
      const giUrl = `https://${url.hostname}/dl?op=player_api&cmd=gi&file_code=${encodeURIComponent(fileCode)}`
        + `&r=${encodeURIComponent(String(Math.floor(Math.random() * 1e13)))}`
        + `&ch=${encodeURIComponent(ch)}&ie=1`;
      assertPublicProbeEntry(giUrl);
      const res = await gotScraping.get(giUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: url.href,
          Accept: 'application/json, text/plain, */*',
          'X-Requested-With': 'XMLHttpRequest',
        },
        timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(res && res.url);
      json = JSON.parse(res.body || '{}');
    } catch {
      throw new NotFoundError('veev: gi api unreachable');
    }
    if (json?.file?.file_status && json.file.file_status !== 'OK') {
      throw new NotFoundError(`veev: file ${json.file.file_status}`);
    }
    const dv = json?.file?.dv;
    if (!Array.isArray(dv) || dv.length === 0) {
      throw new NotFoundError('veev: no dv payload (upstream-dead or premium-only)');
    }

    // 3. decode dv entries → direct veevcdn URLs
    const streams = [];
    for (const entry of dv) {
      try {
        const sDec = lzwDecode(entry.s || '');
        const tDec = lzwDecode(entry.t || '');
        const szDec = lzwDecode(entry.sz || '');
        const src = resolveField(sDec, (o) => /^https?:\/\//.test(o));
        if (!src) continue;
        const type = resolveField(tDec, (o) => /^(video\/|hls$)/.test(o));
        const size = resolveField(szDec, (o) => /^\d+$/.test(o));
        const format = (type || '').includes('hls') || /\.m3u8/i.test(src) ? Format.hls : Format.mp4;

        // Ship through /proxy: the veevcdn gate is TLS-fingerprint sensitive
        // (measured Task 181 — got-scraping chrome fingerprint → 206; node
        // fetch / curl with the same UA → 403), tokens are IP-agnostic but
        // SHORT-LIVED, and the proxy already sends the accepted Chrome UA and
        // forwards Range (native seek). The proxy's got-scraping transport is
        // the same fingerprint class that extracted the URL — the measured
        // 206 path end to end.
        const proxyUrl = new URL('/proxy', ctx.hostUrl);
        proxyUrl.searchParams.set('url', src);
        proxyUrl.searchParams.set('referer', SITE_REFERER);
        if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');

        streams.push({
          url: proxyUrl,
          format,
          qualityLabel: size ? `${size}p` : undefined,
          meta: { ...meta },
        });
      } catch { /* one malformed entry never kills the rest */ }
    }
    if (streams.length === 0) throw new NotFoundError('veev: dv decoded to no stream');
    return streams;
  }
}
