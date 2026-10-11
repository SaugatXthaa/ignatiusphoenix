#!/usr/bin/env node
// Task 254 — modpro family + urlflix views chain deep-probe
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function get(url, referer, follow = true) {
  const r = await gotScraping({ url, headers: { 'user-agent': UA, ...(referer ? { referer } : {}) }, followRedirect: follow, timeout: { request: 22000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] } });
  return r;
}
function dump(tag, r, pats) {
  const b = String(r.body || '');
  console.log(`\n== ${tag}: HTTP ${r.statusCode} len=${b.length} final=${String(r.url || url || '').slice(0, 100)}`);
  for (const p of pats) {
    const hits = [...new Set(b.match(new RegExp(p, 'gi')) || [])].slice(0, 5);
    if (hits.length) { console.log('  PAT', p.slice(0, 55)); hits.forEach(h => console.log('   ', h.slice(0, 135))); }
  }
}

// posts.modpro family (the other 2 links on the Inception post)
const rp = await get('https://posts.modpro.blog/archives/29684', 'https://moviesmod.ai.in/');
dump('posts.modpro 29684', rp, [
  String.raw`href="(https?://[^"]*(?:driveseed|drivehub|hubcloud|gdflix|gofile|vegadrive|pixeldrain)[^"]*)"`,
  String.raw`<title>([^<]+)</title>`,
  String.raw`href="(https?://[^"]{8,120})"`,
]);

// urlflix views page
const rv = await get('https://urlflix.xyz/views/YgIRlAGtDY', 'https://urlflix.xyz/gets/IsHRitpJIL');
dump('urlflix views', rv, [
  String.raw`<title>([^<]+)</title>`,
  String.raw`href="(https?://[^"]*(?:driveseed|drive|gofile|direct)[^"]*)"`,
  String.raw`(?:location\.href|window\.location)\s*=\s*["']([^"']+)["']`,
  String.raw`href="([^"]{6,120})"`,
]);
