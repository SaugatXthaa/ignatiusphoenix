// src/extractor/Waaw.js
// Task 179 (wave 2): waaw.to extractor — Movix delivery.
//
// waaw.to is the Netu.tv family (disqus 'netu-tv.disqus.com', CDN
// cfglobalcdn.com). Movix player_links carry https://waaw.to/f/<id> wrapper
// pages; the /f/ page's own JS forwards to the real player at
// /e/<id>?http_referer=<embedder>. MEASURED (Task 179, Inception
// zwyBd32zpyiK, live probes + full page/JS autopsy):
//
//   1. /e/<id> binds ddos-guard cookies and server-injects the fields the
//      resolve needs: videokeyorig, videoid, secure ("0"), adbn (= userid).
//   2. The playback link comes ONLY from POST /player/get_md5.php
//      (application/json, browser sends no same-site Origin when embedded):
//        { htoken:'', sh:'', ver:'4', secure, adb:<adbn>,
//          v:encodeURIComponent(<videokey>), token:'', gt:'',
//          embed_from:'embed_from', wasmcheck:0, adscore:'',
//          click_hash:'', clickx:0, clicky:0 }
//      → { obf_link, hash, ip, t } — obf_link decodes with the page's un():
//        (no '.' inside) drop first char, split into 3-digit groups, each
//        '%u0<group>', unescape → 'https:' + result (+ '.mp4.m3u8' when the
//        decoded link doesn't already carry an extension).
//        Token shape (page demo + live HTML): …/secip/1/<tok>/<base64-IP>/
//        <unix-expiry>/hls-vod-s03/flv/api/files/videos/<date>/<file>.mp4.m3u8
//        → IP-bound + expiring, so playback MUST ride our own /proxy from the
//        same egress that extracted (mirrors the UqLoad contract).
//   3. GATES measured against this egress: any Origin header on the POST →
//      407 {"407":"1"}; without it, a non-cleared browser-integrity session
//      loops {"try_again":"1","updatecxt":"1"} forever (get_player_image.php
//      never issues hash_image; the adscore WASM signature + ad-stack
//      execution the gate expects wedges headless Chromium and refuses when
//      ad-blocked — a deliberate vise). The resolve here implements the real
//      protocol BOUNDED (page fetch + 2 get_md5 tries) and fails honestly
//      (NotFoundError) on every gate response, so delivery starts the moment
//      upstream relaxes or the egress reputation changes — no retry spirals,
//      no dead cards.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
// Task 390 (audit-cf-run1: got-bare-fetch Waaw.js): entry+final-hop egress policy on scraper rungs (final-hop helper from egress-guard.cjs)
import { assertPublicProbeEntry } from '../utils/guardedProbe.cjs';
import { assertPublicFinalHopUrl } from '../utils/egress-guard.cjs';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// waaw rotates TLDs (to measured on movix; netu family uses .to/.tv/...).
const WAAW_HOST_RE = /(^|\.)waaw\.[a-z]{2,3}(\.[a-z]{2,3})?$/i;
const SITE_FALLBACK = 'https://movix.cash/';
const PLAYBACK_REFERER = 'https://waaw.to/';
const PAGE_TTL = 30 * 60 * 1000; // signed tokens are IP-bound + short-lived; re-resolve well inside 4h

// The /e/ page's `un()` decoder (embed.232.js, deobfuscated Task 179):
// obf_link with no '.' → drop first char, chunk by 3, '%u0<chunk>' each, unescape.
function unObfLink(str) {
  if (typeof str !== 'string' || !str) return '';
  if (str.includes('.')) return str;
  let s = str.substring(1);
  let s2 = '';
  for (let i = 0; i < s.length; i += 3) s2 += '%u0' + s.substr(i, 3);
  try {
    return unescape(s2);
  } catch {
    return '';
  }
}

export class Waaw extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'waaw';
    this.label = 'Waaw';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    return WAAW_HOST_RE.test(url.hostname) && /^\/(f|e)\//i.test(url.pathname);
  }

  async extractInternal(ctx, url, meta) {
    // 1. Player page: /f/<id> is a wrapper whose own JS forwards to
    //    /e/<id>?http_referer=<embedder> — hit /e/ directly with the same
    //    param (measured 200 + full player, movix.cash referer accepted).
    const vidKey = decodeURIComponent(url.pathname.split('/').pop() || '');
    if (!vidKey) throw new NotFoundError('waaw: no video id in url');

    const pageReferer = meta?.referer && /^https?:\/\//.test(meta.referer) ? meta.referer : SITE_FALLBACK;
    const pageUrl = new URL(`/e/${vidKey}`, 'https://waaw.to');
    pageUrl.searchParams.set('http_referer', pageReferer);

    const { gotScraping } = await import('got-scraping');
    const jar = {};
    const absorbCookies = (res) => {
      for (const c of res.headers['set-cookie'] || []) {
        const [pair] = c.split(';');
        const eq = pair.indexOf('=');
        if (eq > 0) jar[pair.slice(0, eq)] = pair.slice(eq + 1);
      }
    };
    const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');

    let page = '';
    try {
      assertPublicProbeEntry(pageUrl.href);
      const res = await gotScraping.get(pageUrl.href, {
        headers: { 'User-Agent': BROWSER_UA, Referer: pageReferer, Accept: 'text/html,*/*' },
        timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
      });
      assertPublicFinalHopUrl(res && res.url);
      absorbCookies(res);
      if (res.statusCode >= 200 && res.statusCode < 300) page = res.body || '';
    } catch { /* gate/network failure → honest zero below */ }
    if (!page) throw new NotFoundError('waaw: player page unreachable');

    // Scrape the server-injected resolve fields (measured shapes).
    const grab = (re) => { const m = re.exec(page); return m ? m[1] : ''; };
    const videoKeyOrig = grab(/videokeyorig\s*=\s*"([^"]+)"/) || vidKey;
    const secure = grab(/secure\s*=\s*"([^"]*)"/) || '0';
    const adbn = grab(/adbn\s*=\s*'([^']*)'/) || grab(/adbn\s*=\s*"([^"]*)"/) || '';

    const xhrHeaders = {
      'User-Agent': BROWSER_UA,
      Referer: pageUrl.href,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      'Accept-Language': 'en-US,en;q=0.9',
      // NO Origin header — measured: any Origin → 407 {"407":"1"}.
      ...(cookieHeader() && { Cookie: cookieHeader() }),
    };
    const postBody = JSON.stringify({
      htoken: '', sh: '', ver: '4', secure, adb: adbn,
      v: encodeURIComponent(videoKeyOrig), token: '', gt: '',
      embed_from: 'embed_from', wasmcheck: 0, adscore: '',
      click_hash: '', clickx: 0, clicky: 0,
    });

    // 2. Bounded get_md5 tries (measured gate: try_again loops forever for
    //    non-cleared sessions — never retry more than twice).
    let data = null;
    for (let attempt = 0; attempt < 2 && !data?.obf_link; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, Math.min(6000, (Number(data?.isec) || 4) * 1000)));
      try {
        assertPublicProbeEntry('https://waaw.to/player/get_md5.php');
        const res = await gotScraping.post('https://waaw.to/player/get_md5.php', {
          headers: xhrHeaders,
          body: postBody,
          timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
        });
        assertPublicFinalHopUrl(res && res.url);
        absorbCookies(res);
        try { data = JSON.parse(res.body); } catch { data = null; }
      } catch { data = null; }
    }

    if (!data || typeof data.obf_link !== 'string' || !data.obf_link) {
      // try_again / 407 / blocked / pending / wrong_recaptcha — the measured
      // gate class. Honest zero; the registry drops silently.
      throw new NotFoundError('waaw: link gate not cleared');
    }

    const decoded = unObfLink(data.obf_link);
    const fileUrl = decoded && /^https?:/.test(decoded) ? decoded : `https:${decoded}`;
    // Malformed decoded strings must degrade honestly (task180: unguarded
    // new URL() here escaped NotFoundError and shipped an error card).
    let parsed;
    try {
      parsed = new URL(fileUrl, 'https://waaw.to');
    } catch {
      throw new NotFoundError('waaw: decoded link unparseable');
    }
    if (!/^https?:$/i.test(parsed.protocol) || /(^|\.)waaw\.[a-z]{2,3}$/i.test(parsed.hostname)) {
      throw new NotFoundError('waaw: decoded link unusable');
    }
    // Measured: the page appends '.mp4.m3u8' when the link lacks an extension.
    const hasExt = /\.(m3u8|mp4|mkv)(\?|$)/i.test(fileUrl);
    const finalUrl = hasExt ? fileUrl : `${fileUrl}.mp4.m3u8`;
    const format = /\.m3u8/i.test(finalUrl) ? Format.hls : Format.mp4;

    // 3. Ship through our /proxy — the secip token is IP-bound; /proxy's
    //    got-scraping fetches present the same egress fingerprint the page
    //    and POSTs used here (UqLoad fingerprint-binding contract).
    const proxyUrl = new URL('/proxy', ctx.hostUrl);
    proxyUrl.searchParams.set('url', finalUrl);
    proxyUrl.searchParams.set('referer', PLAYBACK_REFERER);
    if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');

    return [{
      url: proxyUrl,
      format,
      meta: { ...meta },
    }];
  }
}

// Test surface (task179_unit): the obf_link decoder is the only pure logic.
export const __testables = { unObfLink };
