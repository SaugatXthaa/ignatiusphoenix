// src/extractor/Wishonly.js
// Task 181 (wave 3): wishonly.site / StreamHG extractor — Movix delivery.
//
// MEASURED (Task 181, live Dark Knight embed 164ahdvjmu5t):
//   - Movix emits https://wishonly.site/d/<id> (download page) AND
//     /e/<id> (embed player) links. Both carry the same file id; the
//     StreamHG skin is /HG1/ + xupload.js (SibSoft family).
//   - REFERER GATE (measured matrix): the /e/ page answers
//     "Video embed restricted for this domain" for movix.cash, same-origin,
//     google.com and NO referer. ONLY `Referer: https://lecteurvideo.com/`
//     (movix's iframe_src origin — the same rule uqload enforces, Task 178)
//     returns the real player page. The /d/ page ignores the gate entirely.
//   - DEAD IDS: /d/<dead> → "No such file=<id>"; /e/<dead> →
//     "File is no longer available as it expired or has been deleted."
//     (Inception id vsg991qckw57 measured dead.)
//   - The player page carries ONE p.a.c.k.e.d script (simple substitution
//     packer — the `unpacker` npm package decodes it directly) whose body is
//     a jwplayer("vplayer").setup({sources:[{file: links.hls4||links.hls3||
//     links.hls2, type:"hls"}]}) with three signed variants:
//       hls2: https://<pod>.premilkyway.com/hls2/…/master.m3u8?t=…&e=129600…
//       hls3: https://<pod>.vendorservices.shop/…/master.txt
//       hls4: /stream/<token>/<ts>/<fileId>/master.m3u8   (SAME-ORIGIN)
//   - PLAYBACK (measured): hls4 is a PER-EXTRACTION token path — answering
//     200 m3u8 from the SAME egress that fetched the embed page (verified
//     twice during RE + local e2e), but 403 nginx when probed from a
//     DIFFERENT IP (Task 181 prod verify: Render-extracted token probed from
//     the sandbox → 403 across header sets). IP-BOUND → the card MUST ride
//     the addon's /proxy (same-egress contract, uqload/veev pattern): the
//     proxy fetches from the SAME egress that extracted, with hls=1 so the
//     whole variant/segment tree authenticates.
//   - hls2/hls3 time out from the sandbox egress (geo-class) — hls4 is the
//     primary and always tried first by the player itself.

import { Extractor } from './Extractor.js';
import { NotFoundError } from '../error/index.js';
import { Format } from '../types.js';
import { unpackEval } from '../utils/embed.js';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// StreamHG family: wishonly.site is the Movix-facing mirror of streamhg.<tld>
const WISHONLY_HOST_RE = /(^|\.)(wishonly\.site|streamhg\.[a-z]{2,3}(\.[a-z]{2,3})?)$/i;
const PAGE_REFERER = 'https://lecteurvideo.com/';
const PAGE_TTL = 30 * 60 * 1000;

export class Wishonly extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'wishonly';
    this.label = 'StreamHG';
    this.ttl = PAGE_TTL;
  }

  supports(_ctx, url) {
    return WISHONLY_HOST_RE.test(url.hostname) && /^\/(e|d|f)\//i.test(url.pathname);
  }

  async extractInternal(ctx, url, meta) {
    const { gotScraping } = await import('got-scraping');
    let res;
    try {
      res = await gotScraping.get(url.href, {
        headers: {
          'User-Agent': BROWSER_UA,
          // CRITICAL (measured): lecteurvideo.com is the ONLY accepted
          // referer — every other referer (incl. none) hits the
          // "Video embed restricted for this domain" shell.
          Referer: PAGE_REFERER,
          Accept: 'text/html,*/*',
        },
        timeout: { request: 15000 },
        throwHttpErrors: false,
        http2: false,
      });
    } catch {
      throw new NotFoundError('wishonly: embed unreachable');
    }
    const body = res.body || '';
    if (res.statusCode >= 400 || !body) throw new NotFoundError(`wishonly: page ${res.statusCode}`);
    if (/No such file/i.test(body) || /no longer available/i.test(body)) {
      throw new NotFoundError('wishonly: file dead (upstream-dead id)');
    }
    if (/restricted for this domain/i.test(body)) {
      throw new NotFoundError('wishonly: embed restricted (referer gate)');
    }

    let links = {};
    if (/eval\(function\(p,a,c,k,e/.test(body)) {
      try {
        const unpacked = unpackEval(body);
        const m = unpacked.match(/var\s+links\s*=\s*(\{[^}]+\})/);
        if (m?.[1]) {
          // The links object is plain JSON-ish JS: "hls2":"…","hls3":"…","hls4":"…"
          const re = /"(hls[234])"\s*:\s*"([^"]+)"/g;
          let pair;
          while ((pair = re.exec(m[1]))) links[pair[1]] = pair[2];
        }
        if (!Object.keys(links).length) {
          // fall back to any file: literal in the unpacked body
          const fm = unpacked.match(/file:\s*"([^"]+)"/);
          if (fm?.[1]) links.hls4 = fm[1];
        }
      } catch { /* honest degrade below */ }
    }
    if (!links.hls4 && !links.hls3 && !links.hls2) {
      throw new NotFoundError('wishonly: no hls links in player');
    }

    // Priority hls4||hls3||hls2 (the player's own order). hls4 is same-origin
    // relative — resolve against the page origin. Ship through /proxy: the
    // token path is IP-bound to the extracting egress (measured — see file
    // header), and hls=1 keeps the whole playlist tree authenticating there.
    const pick = links.hls4 || links.hls3 || links.hls2;
    const finalUrl = new URL(pick, url.origin);
    const format = /\.m3u8|master\.txt/i.test(finalUrl.pathname) ? Format.hls : Format.mp4;
    const proxyUrl = new URL('/proxy', ctx.hostUrl);
    proxyUrl.searchParams.set('url', finalUrl.href);
    proxyUrl.searchParams.set('referer', PAGE_REFERER);
    if (format === Format.hls) proxyUrl.searchParams.set('hls', '1');
    return [{ url: proxyUrl, format, meta: { ...meta } }];
  }
}
