#!/usr/bin/env node
// Task 570 — imdbplay main bundle deep scan for the player wiring.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url) => gotScraping({
  url, headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

for (const c of ['routes-EvRLmI5T.js']) {
  const r = await get(`https://www.imdbplay.tech/assets/${c}`);
  const b = String(r.body || '');
  console.log(`=== ${c}: ${r.statusCode} ${b.length}B ===`);
  const urls = [...new Set([...b.matchAll(/["'`](https?:\/\/[^"'`\s]{6,150})["'`]/g)].map((m) => m[1]))];
  console.log('urls:', JSON.stringify(urls.slice(0, 25), null, 1));
}

const b = String((await get('https://www.imdbplay.tech/assets/index-Bm3Ynoxw.js')).body || '');
// keywords around the play action
for (const kw of ['videasy', 'vidking', 'vidlink', '2embed', 'multiembed', 'smashy', 'player.videasy', 'watch.', '/watch', 'server', 'quality', 'sources', 'iframe src', 'setSrc', 'moviePlayer', 'playMovie', 'tt${', 'imdbId']) {
  const idxs = [];
  let i = -1;
  const low = b.toLowerCase();
  while ((i = low.indexOf(kw.toLowerCase(), i + 1)) >= 0 && idxs.length < 2) idxs.push(i);
  for (const ix of idxs) console.log(`[${kw}] …${b.slice(Math.max(0, ix - 150), ix + 220).replace(/\s+/g, ' ')}…\n`);
}
