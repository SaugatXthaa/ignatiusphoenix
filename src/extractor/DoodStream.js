// src/extractor/DoodStream.js
// DoodStream extractor — works WITHOUT MediaFlowProxy
// Extracts direct mp4 URL from doodstream embed pages
//
// Task 127 hardening: the video id is valid on EVERY dood mirror domain, but
// the extractor hard-coded dood.to — a single challenge/403 from one mirror
// (DC-IP gating varies per node, observed live: doodstream.com 301-interstitial
// on one run, clean /pass_md5 page on the next) killed the whole extraction.
// extractInternal now rotates mirrors with the last-good host remembered
// process-wide, so a flaky first hop no longer drops the card.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';

// Mirror rotation order — every host serves the same /e/<id> page.
const DOOD_HOSTS = [
  'dood.to',
  'dood.wf',
  'dood.watch',
  'do0od.com',
  'd000d.com',
  'dood.la',
  'dood.pro',
  'all3do.com',
  'doply.com',
  'vidply.com',
];
const MAX_ATTEMPTS = 6;
const lastGoodHost = { host: null };

export class DoodStream extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'doodstream';
    this.label = 'DoodStream';
    this.ttl = 21600000; // 6h
  }

  supports(_ctx, url) {
    return null !== url.host.match(/dood|do[0-9]go|doood|dooood|ds2play|ds2video|dsvplay|d0o0d|do0od|d0000d|d000d|myvidplay|vidply|all3do|doply|vide0|vvide0|d-s|playmogo/);
  }

  normalize(url) {
    const videoId = url.pathname.replace(/\/+$/, '').split('/').pop();
    return new URL(`https://dood.to/e/${videoId}`);
  }

  async extractInternal(ctx, url, meta) {
    const videoId = url.pathname.replace(/\/+$/, '').split('/').pop();

    // Last-good host first (process-wide learning), then the fixed roster.
    const ordered = [];
    if (lastGoodHost.host) ordered.push(lastGoodHost.host);
    for (const h of DOOD_HOSTS) {
      if (!ordered.includes(h)) ordered.push(h);
      if (ordered.length >= MAX_ATTEMPTS) break;
    }

    for (const host of ordered) {
      const pageUrl = `https://${host}/e/${videoId}`;
      try {
        const html = await this.fetcher.text(ctx, new URL(pageUrl), {
          headers: { Referer: meta.referer ?? pageUrl },
          timeout: 8000,
        });

        if (/Video not found/i.test(html)) {
          return []; // the video itself is gone — mirrors won't help
        }

        // DoodStream uses /pass_md5/ endpoint to build the direct URL.
        // A challenge/interstitial page has no pass_md5 link → next mirror.
        const passMatch = html.match(/(\/pass_md5\/[^"'\s]+)/);
        if (!passMatch || !passMatch[1]) continue;

        const passUrl = new URL(passMatch[1], `https://${host}`);
        const passResponse = (await this.fetcher.text(ctx, passUrl, { timeout: 8000 })).trim();
        // A valid pass response is the CDN base URL; anything else
        // (html challenge, empty) means this mirror is gated → next.
        if (!/^https?:\/\//.test(passResponse)) continue;

        // The direct URL format: https://HOST/{passResponse}{random}.mp4?token=…
        // (token comes from the page's '…'.substr shuffle expression)
        const tokenMatch = html.match(/'([^']{10,})'\.substr/);
        const token = tokenMatch ? tokenMatch[1] : '';
        const randomString = Math.random().toString(36).substring(2, 12);
        const directUrl = new URL(`${passResponse}${randomString}.mp4?token=${token}`);

        lastGoodHost.host = host;
        return [{
          url: directUrl,
          format: Format.mp4,
          meta: { ...meta },
          requestHeaders: { Referer: `https://${host}/` },
        }];
      } catch {
        continue; // network error / timeout on this mirror — try the next
      }
    }

    return [];
  }
}
