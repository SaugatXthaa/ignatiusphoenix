#!/usr/bin/env node
// Probe videasy's new domain .to with the browser-grade client.
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const urls = [
  'https://player.videasy.to/',
  'https://player.videasy.net/movie/27205',
  'https://player.videasy.to/movie/27205',
];
for (const u of urls) {
  try {
    const r = await gotScraping({ url: u, headers: { 'User-Agent': UA }, timeout: { request: 20000 }, throwHttpErrors: false, http2: false, maxRedirects: 4 });
    const body = String(r.body || '');
    const apis = [...new Set((body.match(/\/api\/[a-zA-Z0-9/_?=&-]+/g) || []))].slice(0, 8);
    console.log(u, '=>', r.statusCode, 'bytes=' + body.length, (r.url && r.url !== u ? 'final=' + r.url : ''), apis.length ? '\n   apis: ' + apis.join(' | ') : '');
  } catch (e) {
    console.log(u, '=> ERROR', (e.message || '').slice(0, 100));
  }
}
