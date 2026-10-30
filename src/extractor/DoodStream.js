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
//
// Task 177: class ttl lowered 6h → 30min. The extractor's cached result is a
// /proxy URL carrying a MINTED pass_md5 token (Task 176 IP-lock design); that
// token is short-lived upstream, so a 5-hour-old warm cache served dead cards
// through /proxy (upstream 403 → stuck loading) with no gate coverage — dood
// hosts are not in GATED_HOST_RE. 30min keeps re-mint cost bounded (~2-8s,
// background on warm requests) while every shipped token is fresh.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';
// Task 394 (audit-cf-run1 same-class residue): the ship-time probe dialed
// directUrl — MINTED from the upstream passResponse text — bare. Entry name
// policy before the socket, final-hop check after the redirect-following
// probe; a refusal skips the mirror (fail-closed, same as a dead CDN).
import { isPublicHttpUrl, assertPublicFinalHopUrl } from '../utils/guardedProbe.cjs';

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
    this.ttl = 1800000; // 30min — Task 177: /proxy cards carry a minted
    // pass_md5 token that is far shorter-lived than the old 6h cache; stale
    // warm cards played dead through /proxy (upstream 403, no gate coverage).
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
        // Task 394: passResponse is upstream-controlled — the minted host must
        // pass the public-name policy before the probe socket (a private/odd
        // name is just another gated mirror → next).
        if (!isPublicHttpUrl(directUrl)) continue;

        // Task 143 — ship-time validation: the dood CDN host that serves the
        // pass_md5 response is NOT always the host that answers the direct
        // MP4, AND the dood CDN family TLS-fingerprints its clients (measured
        // live: got-scraping's browser TLS passes while the device's
        // curl/ffmpeg family got connection failures — "ERR fetch failed" on
        // two consecutive production rounds). The probe therefore uses PLAIN
        // undici fetch (non-browser TLS) — if IT cannot connect, the player
        // cannot either. Bounded 8s; a dead CDN falls through to the next
        // mirror instead of shipping a dead card.
        try {
          const probe = await fetch(directUrl.href, {
            headers: { Referer: `https://${host}/`, Range: 'bytes=0-2047' },
            signal: AbortSignal.timeout(8000),
            redirect: 'follow',
          });
          assertPublicFinalHopUrl(probe && probe.url); // Task 394: the adopted redirect hop must also be public
          // Task 189: cancel BEFORE the ok check — only headers are used and
          // the !ok path (gate/404, the common case) previously leaked its body.
          try { await probe.body?.cancel().catch(() => {}); } catch {}
          if (!probe.ok) continue; // 206 IS ok (2xx) — one clause is enough
        } catch {
          continue; // direct CDN unreachable (or egress-refused, Task 394) — try the next mirror
        }

        lastGoodHost.host = host;
        // Task 176 — IP-LOCK FIX: dood's pass_md5 mints the direct URL for the
        // REQUESTER's IP. The ship-time probe passes (same server IP) but the
        // card shipped DIRECT let the PLAYER fetch it — different IP → the CDN
        // answers `error_wrong_ip` (measured 2026-10-04 on VerHdLink and
        // DeVideoSRC cards; connection-refused from non-browser TLS clients —
        // the dood family fingerprints those too). Route the play URL through
        // our own /proxy instead: the proxy egress = the minting egress, so
        // the token validates for every player. Measured: the same cloudatacdn
        // URL that refuses direct device-class connections answers 206
        // video/mp4 in <2s through /proxy with the dood Referer. The proxy
        // streams MP4s unbuffered with Range passthrough, so seeking works.
        const playUrl = new URL('/proxy', ctx.hostUrl);
        playUrl.searchParams.set('url', directUrl.href);
        playUrl.searchParams.set('referer', `https://${host}/`);
        return [{
          url: playUrl,
          format: Format.mp4,
          meta: { ...meta },
        }];
      } catch {
        continue; // network error / timeout on this mirror — try the next
      }
    }

    return [];
  }
}
