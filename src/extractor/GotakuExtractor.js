// src/extractor/GotakuExtractor.js
// gotakuplay.nl embed pages (Gotaku source, Task 448; host moved from
// gotakudl.top — Task 597 measured) — the final-mile
// resolver for the measured gotaku player crypto chain.
//
// The Gotaku source emits RAW rows whose url is the site's own embed page
// (https://gotakuplay.nl/embed/<token>) — the same megaplay-row contract the
// Anikoto source uses. This extractor claims those URLs by shape and, at
// REQUEST time, re-resolves the session (fresh embed → manifest → config)
// and ships the playable card: <hostUrl>/gotaku/hls/<signed payload>
// (master m3u8, decrypted + rewritten by the /gotaku routes in index.js).
//
// Contract notes:
//   - meta._gotakuEpId + meta._gotakuType ride from the source row; without
//     them the embed token is opaque and the extraction is an honest zero.
//   - Task-143 posture: the tree is validated (master → variant → segment
//     head de-obfuscation) BEFORE the card ships; a failed level drops the
//     card — zero playable URLs beats a guaranteed playback error.
//   - The card URL is a STABLE self-host route whose payload carries only
//     {episodeId, serverType} (no session secrets) — durable card caches
//     (Task 225) stay valid; the route re-resolves a fresh session per
//     window (90s dedupe) so playback never rides a stale signature.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';
import { getSession, validateTree, encodePayload } from '../nuvio/gotaku.cjs';

const EMBED_HOST = 'gotakuplay.nl';

export class GotakuExtractor extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'gotaku';
    this.label = 'Gotaku';
    // Session TTL upstream measured ~157s; the 3min extractor card TTL
    // matches the Megaplay posture (stale card ⇒ route re-resolves anyway,
    // but a fresh /stream sweep should not re-mint from a dead cache).
    this.ttl = 3 * 60 * 1000;
  }

  supports(_ctx, url) {
    return url.hostname === EMBED_HOST && url.pathname.startsWith('/embed/');
  }

  async extractInternal(ctx, url, meta) {
    const epId = meta && meta._gotakuEpId;
    const type = meta && meta._gotakuType;
    if (!epId || !type) {
      this.logger?.info?.('GotakuExtractor: embed url without epId/type meta — honest zero');
      return [];
    }
    if (!['hard_sub', 'soft_sub', 'dub'].includes(String(type))) return [];

    let session = null;
    try {
      session = await getSession(epId, type);
    } catch (e) {
      this.logger?.info?.(`GotakuExtractor: session resolve failed for ${epId}:${type} (${String(e?.message || e).slice(0, 60)})`);
      return [];
    }
    let validation = null;
    try {
      validation = await validateTree(session);
    } catch (e) {
      this.logger?.info?.(`GotakuExtractor: tree validation failed for ${epId}:${type} (${String(e?.message || e).slice(0, 60)})`);
      return [];
    }
    if (!validation || !validation.ok) {
      this.logger?.info?.(`GotakuExtractor: tree validation negative for ${epId}:${type} (${validation?.reason || 'unknown'}) — dropping card`);
      return [];
    }

    // Stable signed payload — episode + server only. The route re-resolves
    // the session (fresh keySeed/token) inside its own 90s window.
    const cardUrl = new URL(`/gotaku/hls/${encodePayload({ e: epId, t: type, k: 'master' })}`, ctx.hostUrl);
    const height = validation.quality ? parseInt(validation.quality, 10) || undefined : undefined;

    return [{
      url: cardUrl,
      format: Format.hls,
      label: this.label,
      meta: {
        ...meta,
        ...(height && { height }),
      },
    }];
  }
}
