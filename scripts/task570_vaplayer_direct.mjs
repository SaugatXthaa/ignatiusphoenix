#!/usr/bin/env node
// Task 570 — vaplayer.ru direct embed (TMDB-keyed): gate status + player API.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true, http2: true,
  });
  return r;
};

// 1. direct vaplayer embed page for Inception (TMDB 27205)
const r = await get('https://vaplayer.ru/embed/movie/27205');
const b = String(r.body || '');
console.log('vaplayer.ru/embed/movie/27205:', r.statusCode, b.length, 'B  final:', r.url);
if (b.length < 12000) console.log(b.slice(0, 4000));
else {
  // player structure
  const apis = [...new Set([...b.matchAll(/['"](\/api[^'"]{0,90}|https?:\/\/[^'"]{0,120}[^'"]{0,60})['"]/gi)].map((m) => m[1]))]
    .filter((u) => !/cloudflare|histats|googleapis|gstatic|w3\.org/i.test(u)).slice(0, 25);
  console.log('refs:', JSON.stringify(apis, null, 1));
  const inl = [...b.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim().length > 30);
  for (const s of inl) console.log(`--- INLINE (${s.length}) ---\n${s.replace(/\s+/g, ' ').slice(0, 1500)}\n`);
}
