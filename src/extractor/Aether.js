// src/extractor/Aether.js
// Aether (Fem API / SuperStream) direct stream URLs — shegu.net-family CDN
// files and fem gateway HLS masters.
//
// The Aether source returns direct URLs (https://usaX-asXX.shegu.net/...,
// https://hls.shegu.net/..., fem masters). These play without Referer/Auth
// (same 2Peckle CDN family — verified 200/206 on prod for years). Time-limited
// signatures → short TTL. Must claim BEFORE ExternalUrl so meta (subtitles,
// audioTracks, quality) survives instead of an externalUrl drop.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';

export class Aether extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'aether';
    this.label = 'Aether';
    this.ttl = 600000; // 10min — signed URLs (2Peckle parity)
  }

  supports(_ctx, url, meta) {
    return meta?.sourceId === this.id;
  }

  async extractInternal(_ctx, url, meta) {
    const isHls = /\.m3u8(\?|$)/i.test(url.pathname + url.search);
    // requestHeaders (session Cookie for the leech-locked shegu CDN) must ride
    // at the RESULT level — StreamResolver turns them into proxyHeaders so
    // /proxy injects the cookie at play time. Measured dropped by the plain
    // passthrough (proxyHeaders: null on prod, task 303 fix5).
    return [{
      url,
      format: isHls ? Format.hls : Format.mp4,
      ...(meta?.requestHeaders ? { requestHeaders: meta.requestHeaders } : {}),
      meta: { ...meta },
    }];
  }
}
