#!/usr/bin/env node
// Task 570 — www.imdbplay.tech /movie/ttX page: find the player chain.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://www.imdbplay.tech/movie/tt1375666',
  headers: { 'User-Agent': UA, Accept: 'text/html' },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});
const b = String(r.body || '');
console.log('status:', r.statusCode, 'len:', b.length);

// iframes + player config
const ifr = [...b.matchAll(/<iframe[^>]*>/g)].map((m) => m[0].replace(/\s+/g, ' ').slice(0, 260));
console.log('iframes:', JSON.stringify(ifr, null, 1));
const apis = [...new Set([...b.matchAll(/['"](\/api[^'"]{0,90}|https?:\/\/[^'"]{0,120}(?:api|embed|player|stream|vid)[^'"]{0,70})['"]/gi)].map((m) => m[1]))].slice(0, 30);
console.log('api-ish:', JSON.stringify(apis, null, 1));
// window.CFG or similar config blobs
const cfg = b.match(/(?:window\.)?(?:CFG|PLAYER|CONFIG|VA_|vs_)['"]?\s*[=:]\s*\{[\s\S]{0,500}?\}/g);
if (cfg) for (const c of cfg.slice(0, 6)) console.log('CFG:', c.replace(/\s+/g, ' ').slice(0, 400));
// server buttons / episode structure
const btns = [...new Set([...b.matchAll(/data-(?:id|server|src|link)[^>]{0,120}/g)].map((m) => m[0].replace(/\s+/g, ' ').slice(0, 140)))].slice(0, 20);
console.log('data-attrs:', JSON.stringify(btns, null, 1));
// script srcs (player bundles)
const scripts = [...new Set([...b.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]))];
console.log('scripts:', JSON.stringify(scripts.slice(0, 15), null, 1));
