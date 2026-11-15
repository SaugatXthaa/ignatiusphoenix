#!/usr/bin/env node
// Task 570 — vidbolt resolve API full contract: movie + tv + sources + subs,
// and the rousav.tech master Referer policy (Task-452 class host).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, Referer: 'https://vidbolt.xyz/', Origin: 'https://vidbolt.xyz' };
const get = (url, hdrs = {}) => gotScraping({
  url, headers: { ...H, ...hdrs },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 },
});

// 1. movie resolve (Inception)
const mv = await get('https://vidbolt.xyz/api/resolve?id=27205&type=movie');
const mvj = JSON.parse(String(mv.body || '{}'));
console.log('MOVIE status:', mv.statusCode, 'server:', mvj.stream?.server, 'sources:', (mvj.stream?.sources || []).length);
for (const s of (mvj.stream?.sources || [])) {
  console.log(`  - ${s.kind} ${s.quality} ${String(s.url).slice(0, 90)}`);
}
const subs = (mvj.stream?.sources?.[0]?.master || '').match(/#EXT-X-MEDIA:TYPE=SUBTITLES[^#]*URI="([^"]+)"/g) || [];
console.log('  subtitle groups in master:', subs.length);
console.log('  master head:', String(mvj.stream?.sources?.[0]?.master || '').slice(0, 260));
console.log('  other keys:', Object.keys(mvj.stream || {}), 'top:', Object.keys(mvj));

// 2. tv resolve (GoT S1E1)
const tv = await get('https://vidbolt.xyz/api/resolve?id=1399&type=tv&season=1&episode=1');
const tvj = JSON.parse(String(tv.body || '{}'));
console.log('\nTV status:', tv.statusCode, 'server:', tvj.stream?.server, 'sources:', (tvj.stream?.sources || []).length);
for (const s of (tvj.stream?.sources || []).slice(0, 3)) console.log(`  - ${s.kind} ${s.quality} ${String(s.url).slice(0, 90)}`);

// 3. rousav.tech master Referer policy (Task-452: Referer-gated family)
const hls = mvj.stream?.sources?.[0]?.url;
if (hls) {
  for (const [lbl, hdrs] of [
    ['bare', {}],
    ['vidbolt-referer', { Referer: 'https://vidbolt.xyz/', Origin: 'https://vidbolt.xyz' }],
    ['generic-referer', { Referer: 'https://vidbolt.xyz/embed/movie/27205' }],
  ]) {
    try {
      const r = await gotScraping({
        url: hls, headers: { 'User-Agent': UA, ...hdrs },
        headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
        throwHttpErrors: false, timeout: { request: 15000 },
      });
      const b = String(r.rawBody || '');
      console.log(`master ${lbl}: ${r.statusCode} ${b.length}B m3u8=${b.startsWith('#EXTM3U')}`);
    } catch (e) { console.log(`master ${lbl}: ERR ${String(e.message).slice(0, 70)}`); }
  }
}
