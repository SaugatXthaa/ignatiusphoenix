#!/usr/bin/env node
// Task 570 — imdb.su inline script dump + API contract probes.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
  });
  return r;
};

// 1. Inline scripts of the home page
const home = await get('https://imdb.su/');
const b = String(home.body || '');
const inline = [...b.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim().length > 20);
for (const s of inline) console.log(`--- INLINE SCRIPT (${s.length} chars) ---\n${s.replace(/\s+/g, ' ').slice(0, 2600)}\n`);
const ids = [...new Set([...b.matchAll(/id="([a-z0-9_-]+)"/gi)].map((m) => m[1]))];
console.log('element ids:', ids.slice(0, 40).join(', '));

// 2. What is /api/type?id= — probe with an Inception-ish id guess shapes
for (const u of ['https://imdb.su/api/type?id=tt1375666', 'https://imdb.su/api/type?id=1375666']) {
  try {
    const r = await get(u, { Accept: 'application/json', Referer: 'https://imdb.su/' });
    console.log(`\nGET ${u} -> ${r.statusCode} ${String(r.body || '').length}B`);
    console.log('body:', String(r.body || '').replace(/\s+/g, ' ').slice(0, 500));
  } catch (e) { console.log(`GET ${u} ERR ${e.message}`); }
}
