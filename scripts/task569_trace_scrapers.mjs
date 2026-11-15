#!/usr/bin/env node
// Task 569 — trace the standalone nuvio scrapers for down sources, from sandbox.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);

const which = process.argv[2] || 'anisnatch';

if (which === 'anisnatch') {
  const mod = require_('../src/nuvio/anisnatch.cjs');
  console.log('exports:', Object.keys(mod).join(', '));
  const t0 = Date.now();
  try {
    const streams = await mod.getStreams(
      { title: 'Frieren', year: 2023, tmdbId: '209867', anilistId: 154587 },
      'tv', 2, 1,
    );
    console.log('anisnatch streams:', Array.isArray(streams) ? streams.length : typeof streams,
      'in', Date.now() - t0, 'ms');
    if (Array.isArray(streams) && streams[0]) {
      console.log('first:', (streams[0].name || '').slice(0, 50), (streams[0].url || '').slice(0, 70));
    }
  } catch (e) {
    console.log('anisnatch ERROR:', e.message);
  }
} else if (which === 'videasy') {
  const mod = require_('../src/nuvio/filmu.cjs');
  console.log('exports:', Object.keys(mod).join(', '));
  const t0 = Date.now();
  try {
    const streams = await mod.getVideasyStreams('27205', 'movie', null, null, { title: 'Inception', year: '2010' });
    console.log('videasy streams:', Array.isArray(streams) ? streams.length : typeof streams,
      'in', Date.now() - t0, 'ms');
    if (Array.isArray(streams) && streams[0]) {
      console.log('first:', (streams[0].name || '').slice(0, 50), (streams[0].url || '').slice(0, 70));
    }
  } catch (e) {
    console.log('videasy ERROR:', e.message);
  }
}
