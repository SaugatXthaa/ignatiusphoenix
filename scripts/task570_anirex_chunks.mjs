#!/usr/bin/env node
// Task 570 — anirex SvelteKit chunks: find the player/stream API.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url) => gotScraping({
  url, headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});

const start = await get('https://anirex.to/_app/immutable/entry/start.iS3tR41l.js');
const sb = String(start.body || '');
console.log('start.js:', start.statusCode, sb.length, 'B');
// app chunk + route chunks referenced
const refs = [...new Set([...sb.matchAll(/["_']([^"']+\.js)["']/g)].map((m) => m[1]))];
console.log('refs:', refs.slice(0, 10));

const app = await get('https://anirex.to/_app/immutable/entry/app.7h-J8-P8.js');
const ab = String(app.body || '');
console.log('app.js:', app.statusCode, ab.length, 'B');
// route module map — find watch-page chunk name
const routes = [...new Set([...ab.matchAll(/["_']([^"']*_app[^"']*\.js)["']/g)].map((m) => m[1]))];
const nodes = [...new Set([...ab.matchAll(/["'](\/_app\/immutable\/nodes\/[^"']+\.js)["']/g)].map((m) => m[1]))];
console.log('nodes:', nodes.slice(0, 20));

// probe common player API shapes directly
const probes = [
  '/api/anime/ore-dake-level-up-na-ken-151807/episodes?page=1',
  '/api/episode/88357/servers',
  '/api/watch/88357',
  '/api/anime/9418/episode/1/sources',
  '/api/episode/88357/sources',
];
for (const p of probes) {
  const r = await get('https://anirex.to' + p);
  const b = String(r.body || '');
  console.log(`${p}: ${r.statusCode} ${b.slice(0, 140).replace(/\s+/g, ' ')}`);
}
