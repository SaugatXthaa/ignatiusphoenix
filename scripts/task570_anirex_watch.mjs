#!/usr/bin/env node
// Task 570 — anirex.to watch page: player + server APIs.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url, hdrs = {}) => gotScraping({
  url, headers: { 'User-Agent': UA, ...hdrs },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

// search data for Solo Leveling (anilist 151807)
const s = await get('https://anirex.to/api/search?q=solo%20leveling', { Accept: 'application/json' });
const sj = JSON.parse(String(s.body || '{}'));
console.log('search hits:', JSON.stringify(sj.data?.slice(0, 3), null, 1));

// watch page
const w = await get('https://anirex.to/watch/full-metal-panic-boy-meets-girl-115914/1', { Accept: 'text/html' });
const b = String(w.body || '');
console.log('\nwatch page:', w.statusCode, b.length, 'B');

// api endpoints on the page
const apis = [...new Set([...b.matchAll(/["'](\/api[^"']{0,110})["']/g)].map((m) => m[1]))];
console.log('api refs:', JSON.stringify(apis.slice(0, 30), null, 1));

// player/server structures
for (const kw of ['server', 'sources', 'iframe', 'player', 'episode', 'stream', 'embed', 'vid']) {
  let i = -1; let n = 0;
  while ((i = b.toLowerCase().indexOf(kw, i + 1)) >= 0 && n < 3) {
    n++;
    const seg = b.slice(Math.max(0, i - 110), i + 170).replace(/\s+/g, ' ');
    if (!/api|server|source|stream|player|embed/i.test(seg)) continue;
    console.log(`[${kw}] …${seg.slice(0, 240)}…`);
  }
}
