#!/usr/bin/env node
/** Task 186b: direct scraper diag — why 0 streams from 4khdhub_one.cjs right now? */
import { createRequire } from 'module';
import { Fetcher } from '../src/utils/Fetcher.js';
const require_ = createRequire(import.meta.url);
const { getStreams } = require_('../src/nuvio/4khdhub_one.cjs');

const fetcher = new Fetcher(console);
const ctx = { hostUrl: new URL('http://localhost:7000/'), id: 'task186b-local', ip: '127.0.0.1', config: { multi: 'on', en: 'on' } };

const t0 = Date.now();
try {
  const r = await getStreams(27205, 'movie', null, null, { fetcher, ctx }); // Inception TMDB 27205
  console.log(`Inception (tmdb 27205): ${r.length} cards @${Date.now() - t0}ms`);
  for (const s of r.slice(0, 5)) console.log('  ', s.quality, '|', String(s.url).slice(0, 90));
} catch (e) {
  console.error('getStreams THREW:', e?.message || e);
}

// site liveness
try {
  const res = await fetch('https://4khdhub.one/', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
  console.log('site / status:', res.status, res.headers.get('content-type'));
} catch (e) {
  console.log('site / FAILED:', e?.message || e);
}
try {
  const res2 = await fetch('https://4khdhub.one/?s=inception', { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(15000) });
  const body = await res2.text();
  console.log('search status:', res2.status, 'bytes:', body.length, '| has movie-card:', body.includes('movie-card'), '| has content-file:', body.includes('content-file'));
} catch (e) {
  console.log('search FAILED:', e?.message || e);
}
