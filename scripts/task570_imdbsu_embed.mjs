#!/usr/bin/env node
// Task 570 — imdb.su embed page deep-dive: what powers the player?
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
  });
  return r;
};

const r = await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
const b = String(r.body || '');
console.log('=== /embed/movie/tt1375666 ->', r.statusCode, b.length, 'B');
// iframe / player refs
const iframes = [...b.matchAll(/<iframe[^>]*>/g)].map((m) => m[0].replace(/\s+/g, ' ').slice(0, 220));
console.log('iframes:', JSON.stringify(iframes, null, 1));
const scripts = [...b.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
console.log('scripts:', JSON.stringify(scripts, null, 1));
const urls = [...new Set([...b.matchAll(/['"](https?:\/\/[^'"]{5,120})['"]/g)].map((m) => m[1]))].filter((u) => !/cloudflare|histats|googleapis|gstatic|fontawesome|w3\.org/i.test(u));
console.log('external urls:', JSON.stringify(urls.slice(0, 25), null, 1));
const inline = [...b.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim().length > 30);
for (const s of inline) console.log(`\n--- INLINE (${s.length}) ---\n${s.replace(/\s+/g, ' ').slice(0, 2200)}`);
