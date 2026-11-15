#!/usr/bin/env node
// Task 570 — imdbplay movie._id chunks: find the player API.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url) => gotScraping({
  url, headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

for (const c of ['movie._id-DcLHySsl.js', 'movie._id-CNlXjfvK.js', 'movie._id-Dn2Cg1ow.js']) {
  const r = await get(`https://www.imdbplay.tech/assets/${c}`);
  const b = String(r.body || '');
  console.log(`\n=== ${c}: ${r.statusCode} ${b.length}B ===`);
  const urls = [...new Set([...b.matchAll(/["'`](https?:\/\/[^"'`\s]{6,150})["'`]/g)].map((m) => m[1]))]
    .filter((u) => !/youtube|google|cloudflare|w3\.org|schema|tmdb|image\./i.test(u));
  if (urls.length) console.log('urls:', JSON.stringify(urls.slice(0, 20), null, 1));
  for (const kw of ['api', 'embed', 'player', 'stream', 'source', 'server', 'iframe', 'vaplayer', 'vidsrc']) {
    const idxs = [];
    let i = -1;
    while ((i = b.toLowerCase().indexOf(kw, i + 1)) >= 0 && idxs.length < 3) idxs.push(i);
    for (const ix of idxs) {
      console.log(`[${kw}] …${b.slice(Math.max(0, ix - 130), ix + 170).replace(/\s+/g, ' ')}…`);
    }
  }
}
