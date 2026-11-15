#!/usr/bin/env node
// Task 570 — imdbplay player component chunk (takedown-notice-*.js).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://www.imdbplay.tech/assets/takedown-notice-BUoL2-0j.js',
  headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});
const b = String(r.body || '');
console.log('chunk:', r.statusCode, b.length, 'B');
// find all http(s) urls
const urls = [...new Set([...b.matchAll(/["'`](https?:\/\/[^"'`\s]{6,160})["'`]/g)].map((m) => m[1]))];
console.log('urls:', JSON.stringify(urls.slice(0, 40), null, 1));
// player-relevant keyword contexts
for (const kw of ['embed', 'api', 'server', 'source', 'vidsrc', 'vaplayer', 'iframe', 'm3u8', '.php', 'proxy', 'player']) {
  let i = -1; let n = 0;
  while ((i = b.toLowerCase().indexOf(kw, i + 1)) >= 0 && n < 4) {
    n++;
    console.log(`[${kw}] …${b.slice(Math.max(0, i - 120), i + 180).replace(/\s+/g, ' ')}…`);
  }
}
