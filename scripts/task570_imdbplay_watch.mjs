#!/usr/bin/env node
// Task 570 — imdbplay watch chunk: the actual player wiring.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://www.imdbplay.tech/assets/watch._type._slug-DJ7LAi8J.js',
  headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
});
const b = String(r.body || '');
console.log('watch chunk:', r.statusCode, b.length, 'B');
console.log(b.slice(0, 6000).replace(/`/g, "'"));
