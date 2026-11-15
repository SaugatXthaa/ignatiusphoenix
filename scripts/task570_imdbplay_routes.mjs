#!/usr/bin/env node
// Task 570 — imdbplay.tech route/lazy-chunk census.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url) => gotScraping({
  url, headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

// 1. lazy chunk imports in main bundle
const b = String((await get('https://www.imdbplay.tech/assets/index-Bm3Ynoxw.js')).body || '');
const chunks = [...new Set([...b.matchAll(/["'`](\.?\/assets\/[A-Za-z0-9_-]+\.js)["'`]/g)].map((m) => m[1]))];
console.log('lazy chunks:', chunks.slice(0, 30));
const dyn = [...b.matchAll(/import\(([^)]{1,120})\)/g)].map((m) => m[1].replace(/\s+/g, ' ').slice(0, 100));
console.log('dynamic imports:', dyn.slice(0, 20));

// 2. route probes
for (const p of ['/watch/tt1375666', '/embed/movie/tt1375666', '/play/tt1375666', '/movie/tt1375666/watch', '/tv/tt0959621/1/1', '/embed/tv/tt0959621/1/1']) {
  const r = await get('https://www.imdbplay.tech' + p);
  const body = String(r.body || '');
  const title = (body.match(/<title[^>]*>([^<]{0,80})/i) || [])[1] || '';
  console.log(`${p.padEnd(26)} ${r.statusCode} ${body.length}B  ${title.trim().slice(0, 60)}`);
}
