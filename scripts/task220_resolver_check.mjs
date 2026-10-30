#!/usr/bin/env node
// Task 220 — resolve the embed-class cards through the REAL ExtractorRegistry
// (the same path /extract uses at play time) and probe the resulting URLs.
'use strict';
import { ExtractorRegistry } from '../src/extractor/ExtractorRegistry.js';
import { createExtractors } from '../src/extractor/index.js';

const logger = { log: () => {}, info: () => {}, warn: () => {}, error: (...a) => console.error('[logger]', ...a) };
const fetcher = { get: async (url, opts = {}) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000), ...opts });
  return { status: r.status, json: () => r.json(), text: () => r.text() };
} };

const CARDS = [
  { label: 'cinehdplus', url: 'https://unlimplay.com/f/embed/movie/tt1375666', meta: { referer: 'https://cinehdplus.surf/' } },
  { label: 'vidfast', url: 'https://vidfast.vc/movie/27205', meta: { vidking: { tmdbId: 'movie/27205' }, sourceId: 'vidfast' } },
  { label: 'vegamovies', url: 'https://vegamovies.enterprises/movie/27205', meta: { vidking: { tmdbId: 'movie/27205' }, sourceId: 'vegamovies' } },
  { label: 'vixsrc', url: 'https://vixsrc.to/api/playlist/27205?token=', meta: { nuvioReferer: 'https://vixsrc.to/', nuvioOrigin: 'https://vixsrc.to', nuvioDirectWithHeaders: true, sourceId: 'vixsrc' } },
  { label: 'anikototv', url: 'https://anikoto.tv/', meta: {} },
];

const ctx = { hostUrl: new URL('https://ignatiusphoenix-r82q.onrender.com'), id: 't220', ip: '127.0.0.1', config: {} };

async function probeDirect(url, headers) {
  try {
    const r = await fetch(url, { headers: headers || {}, signal: AbortSignal.timeout(15000) });
    const ct = r.headers.get('content-type') || '';
    if (!r.ok) return `HTTP ${r.status}`;
    const head = (await r.text()).slice(0, 1000);
    if (head.startsWith('#EXTM3U')) {
      const widths = [...head.matchAll(/RESOLUTION=(\d+)x(\d+)/g)].map(m => Number(m[1]));
      const maxW = widths.length ? Math.max(...widths) : 0;
      return `HLS maxW=${maxW}${maxW >= 3840 ? ' TRUE-4K' : maxW >= 1920 ? ' FHD' : ''}`;
    }
    return `bytes ${ct.split(';')[0]}`;
  } catch (e) { return 'ERR ' + String(e?.message).slice(0, 30); }
}

(async () => {
  const extractors = createExtractors(fetcher, logger);
  const registry = new ExtractorRegistry(logger, extractors);
  for (const c of CARDS) {
    try {
      const t0 = Date.now();
      const results = await Promise.race([
        registry.handle(ctx, new URL(c.url), c.meta, false),
        new Promise(r => setTimeout(() => r(null), 30000)),
      ]);
      const ms = Date.now() - t0;
      if (!results || results.length === 0) {
        console.log(`${c.label.padEnd(12)} → 0 expansions (${ms}ms)`);
        continue;
      }
      console.log(`${c.label.padEnd(12)} → ${results.length} result(s) (${ms}ms)`);
      for (const r of results.slice(0, 3)) {
        const u = r.url?.href || String(r.url);
        const v = await probeDirect(u, r.meta?.nuvioReferer ? { Referer: r.meta.nuvioReferer, Origin: r.meta.nuvioOrigin } : r.requestHeaders);
        console.log('    ', String(u).slice(0, 90), '→', v);
      }
    } catch (e) {
      console.log(`${c.label.padEnd(12)} → EXTRACT ERR ${String(e?.message).slice(0, 60)}`);
    }
  }
  process.exit(0);
})();
