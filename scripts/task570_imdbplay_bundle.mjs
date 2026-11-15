#!/usr/bin/env node
// Task 570 — imdbplay.tech SPA bundle: extract player/API endpoints.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://www.imdbplay.tech/assets/index-Bm3Ynoxw.js',
  headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 },
});
const b = String(r.body || '');
console.log('bundle:', r.statusCode, b.length, 'B');

// All URL-ish string literals that look like APIs/players
const urls = [...new Set([...b.matchAll(/["'`](https?:\/\/[^"'`\s]{6,140})["'`]/g)].map((m) => m[1]))]
  .filter((u) => !/youtube|google|cloudflare|w3\.org|schema|facebook|twitter|instagram/i.test(u));
console.log('external urls:', JSON.stringify(urls.slice(0, 40), null, 1));

// relative API paths
const rel = [...new Set([...b.matchAll(/["'`](\/(?:api|v\d|ajax|embed|player|stream)[^"'`\s]{0,100})["'`]/g)].map((m) => m[1]))];
console.log('relative paths:', JSON.stringify(rel.slice(0, 40), null, 1));

// vidsrc / vaplayer / api.php mentions with context
for (const kw of ['api.php', 'vidsrc', 'vaplayer', 'vs_src', 'garageband', 'vidsrcme', 'cloudorchestra', 'peregrine', 'strategicgrowth', 'scalableimpact', 'nextgencloud']) {
  const idx = b.indexOf(kw);
  if (idx >= 0) {
    console.log(`\n--- ${kw} @${idx} ---`);
    console.log(b.slice(Math.max(0, idx - 200), idx + 320).replace(/\s+/g, ' '));
  } else {
    console.log(`\n--- ${kw}: NOT FOUND ---`);
  }
}
