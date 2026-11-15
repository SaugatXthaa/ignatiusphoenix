// src/extractor/AnirexEmbed.js
// Task 570 — anirex.to (the allwish lane) player-card claimer.
//
// The allwish source now ports to anirex.to (owner: "Allwish.me to
// https://anirex.to/home (check its working)"). MEASURED 2026-11-15: the
// anirex watch API (/api/v1/watch/{anilistId}/{ep}) is open server-side and
// returns the episode's player URL — a flixcloud.cc embed (audio:"dual", one
// player carries sub+dub). flixcloud.cc is the Task-264 ReAnime terminal
// class for SERVER transports (CF managed challenge on every datacenter
// fetch — headless AND got-scraping both land on "Just a moment"), so the
// addon cannot resolve it into an m3u8 — but the page IS the site's own
// player and works in a real browser/WebView context (exactly the traffic
// class that plays it).
//
// This extractor claims ONLY that shape — meta.sourceId === 'allwish' on a
// flixcloud.cc URL (the same sourceId-claiming pattern NuvioExtractor uses)
// — and ships it as an isExternal card: the resolver's buildUrl turns it
// into { externalUrl } which Stremio/Nuvio open in their web player. No
// shared file changed; the claim cannot touch any other source's cards.
//
// Honest-zero law: any OTHER url from the allwish source (a future server
// host, a redirect drift) falls through to the normal chain here ([] return),
// never shipped raw.

import { Format } from '../types.js';
import { Extractor } from './Extractor.js';

const ANIREX_PLAYER_HOST = /(^|\.)flixcloud\.cc$/i;

export class AnirexEmbed extends Extractor {
  constructor(fetcher, logger) {
    super(fetcher, logger);
    this.id = 'anirex';
    this.label = 'Anirex';
    this.ttl = 1800000; // 30min — the player token is episode-scoped
  }

  supports(_ctx, url, meta) {
    return meta?.sourceId === 'allwish' && ANIREX_PLAYER_HOST.test(url.hostname);
  }

  async extractInternal(_ctx, url, meta) {
    // The embed page IS the playable unit (the site's own dual-audio player);
    // server-side resolution is the Task-264 terminal CF class. Ship the
    // web-player card and let the client open it.
    return [
      {
        url,
        format: Format.unknown,
        isExternal: true,
        label: `${url.host}`,
        meta,
      },
    ];
  }
}
