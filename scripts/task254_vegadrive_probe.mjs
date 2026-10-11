#!/usr/bin/env node
// Task 254 — vegadrive page structure probe (find the direct-download mechanism)
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const r = await gotScraping({
  url: 'https://one.vegadrive.me/s/Nk6zyrnQlRm8YWSq8ZsOtztqdUcjhYAcism1b4wcrmj8jjoo',
  headers: { 'user-agent': UA, referer: 'https://nexdrive.beer/' },
  timeout: { request: 25000 }, throwHttpErrors: false,
});
const html = r.body || '';
console.log('status', r.statusCode, 'len', html.length);
const pats = [
  'href="([^"]{4,120})"',
  String.raw`fetch\(\s*['"]([^'"]+)['"]`,
  String.raw`['"]/(api|dl|download|file)[^'"]{1,80}['"]`,
  String.raw`token['"]?\s*[:=]\s*['"]([^'"]{6,80})`,
];
for (const p of pats) {
  const hits = [...new Set(html.match(new RegExp(p, 'g')) || [])].slice(0, 12);
  if (hits.length) { console.log('PAT', p.slice(0, 46)); hits.forEach(h => console.log('  ', h.slice(0, 130))); }
}
