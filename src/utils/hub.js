// src/utils/hub.js

export const DEAD_HUBCLOUD_HOSTS = new Set([
  'hubcloud.ink', 'hubcloud.co', 'hubcloud.cc', 'hubcloud.me', 'hubcloud.xyz',
]);

export const HUB_HOST_PATTERN = /hubcdn|hubcloud|hubdrive|gdflix|gyanigurus/;

// Task 150: 90s — HubCloud workers.dev finals embed short-lived tokens:
// measured live, the same URL answers 206 at issue then 403 ~2min later
// (Task 92 flap) and videasy-class tokens died even faster. 5min cached
// finals past that edge; 90s keeps warm-path latency while staying under
// the measured flap window. The 4khdhub/fourkhdhubone cards are immune
// regardless (/dl play-time re-resolve); this protects the other hub-family
// sources that still ship direct finals.
export const HUBCLOUD_CACHE_TTL = 90 * 1000; // 90 seconds
