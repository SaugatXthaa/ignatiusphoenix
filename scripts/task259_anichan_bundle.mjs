#!/usr/bin/env node
// Task 259 — anichan bundle recheck: chunk 7621 + a watch page
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const r = await gotScraping({ url: 'https://anichan.to/_next/static/chunks/7621-0af6096d6d01f758.js', headers: { 'user-agent': UA, referer: 'https://anichan.to/' }, timeout: { request: 20000 }, throwHttpErrors: false });
const b = String(r.body || '');
console.log('chunk7621:', r.statusCode, b.length);
console.log('  session mentions:', (b.match(/session/g) || []).length);
console.log('  /api/ paths:', [...new Set([...b.matchAll(/["'](\/api\/[a-z/\-]+)["']/g)].map(m => m[1]))].slice(0, 12));
console.log('  X-Wk mentions:', (b.match(/[xX]-[wW]k/g) || []).length);
const wk = [...b.matchAll(/"([a-f0-9]{8})"/g)].map(m => m[1]);
console.log('  8-hex consts:', [...new Set(wk)].slice(0, 8));

// find a watch page via the homepage's anime links
const home = await gotScraping({ url: 'https://anichan.to/', headers: { 'user-agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false });
const animeLinks = [...new Set([...String(home.body).matchAll(/href="(\/anime\/[^"]+)"/g)].map(m => m[1]))];
console.log('anime links:', animeLinks.length, animeLinks.slice(0, 3));
if (animeLinks.length) {
  const wp = await gotScraping({ url: 'https://anichan.to' + animeLinks[0], headers: { 'user-agent': UA, referer: 'https://anichan.to/' }, timeout: { request: 20000 }, throwHttpErrors: false });
  const wb = String(wp.body || '');
  console.log('watch page:', wp.statusCode, wb.length);
  const watchChunks = [...new Set([...wb.matchAll(/\/_next\/static\/chunks\/([a-z0-9-]+\.js)/g)].map(m => m[1]))];
  console.log('  page chunks:', watchChunks.filter(c => !/webpack|main-app|polyfills/.test(c)).slice(0, 10));
  const apiMentions = [...new Set([...wb.matchAll(/["'](\/api\/watch[a-z/\-]*)["']/g)].map(m => m[1]))];
  console.log('  /api/watch paths:', apiMentions);
}
process.exit(0);
