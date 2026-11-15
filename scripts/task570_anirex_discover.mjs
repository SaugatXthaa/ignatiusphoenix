#!/usr/bin/env node
// Task 570 — anirex.to platform discovery: search API + player chain.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url, hdrs = {}) => gotScraping({
  url, headers: { 'User-Agent': UA, ...hdrs },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

// 1. home structure
const h = await get('https://anirex.to/home');
const b = String(h.body || '');
console.log('home:', h.statusCode, b.length, 'B');
console.log('platform:', { next: /__NEXT_DATA__/.test(b), nuxt: /__NUXT__/.test(b), astro: /astro/.test(b) });

// api-ish strings in HTML
const apis = [...new Set([...b.matchAll(/["'](\/api[^"']{0,100}|https?:\/\/[^"'\s]{0,120}\/api[^"'\s]{0,80})["']/g)].map((m) => m[1]))].slice(0, 25);
console.log('api refs:', JSON.stringify(apis, null, 1));

// anime links (slug shape)
const slugs = [...new Set([...b.matchAll(/href="(\/(?:anime|watch)\/[^"']{0,90})"/g)].map((m) => m[1]))].slice(0, 15);
console.log('anime links:', JSON.stringify(slugs, null, 1));

// 2. probe common search APIs
for (const u of [
  'https://anirex.to/api/search?q=solo%20leveling',
  'https://anirex.to/api/anime/search?q=solo%20leveling',
  'https://anirex.to/search?q=solo%20leveling',
]) {
  const r = await get(u, { Accept: 'application/json' });
  const bb = String(r.body || '');
  console.log(`${u.slice(20)}: ${r.statusCode} ${bb.length}B ${bb.replace(/\s+/g, ' ').slice(0, 150)}`);
}
