#!/usr/bin/env node
// Task 254 — moviesmod chain probe: post → modpro.blog → driveseed → direct
// Validates the uploaded moviesmod.js logic against the LIVE site (2026-10).
import { gotScraping } from 'got-scraping';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' };

async function get(url, referer, follow = true) {
  const r = await gotScraping({
    url, headers: { ...H, ...(referer ? { referer } : {}) }, followRedirect: follow,
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  });
  return r;
}

// 1. modpro link from the Inception post (1080p class)
const r1 = await get('https://links.modpro.blog/archives/5787', 'https://moviesmod.ai.in/');
const b1 = String(r1.body || '');
console.log('== modpro 5787:', r1.statusCode, 'len', b1.length, 'final', (r1.url || '').slice(0, 90));
for (const p of [
  String.raw`href="(https?://(?:driveseed|tech\.[a-z]+|episodes\.modpro\.blog)[^"]+)"`,
  String.raw`href="([^"]*(?:driveseed|seed)[^"]*)"`,
  String.raw`window\.location[^;]{0,120}`,
  String.raw`<title>([^<]+)</title>`,
]) {
  const hits = [...new Set(b1.match(new RegExp(p, 'gi')) || [])].slice(0, 6);
  if (hits.length) { console.log(' PAT', p.slice(0, 50)); hits.forEach(h => console.log('  ', h.slice(0, 130))); }
}

// 2. whatever driveseed-ish link we found, follow it
const dsLink = (b1.match(/href="(https?:\/\/[^"]*driveseed[^"]+)"/i) || [])[1];
if (dsLink) {
  console.log('\n== following driveseed:', dsLink);
  const r2 = await get(dsLink, 'https://links.modpro.blog/');
  const b2 = String(r2.body || '');
  console.log('status', r2.statusCode, 'len', b2.length, 'final', (r2.url || '').slice(0, 110));
  for (const p of [
    String.raw`window\.location\.replace\("([^"]+)"\)`,
    String.raw`(Size|Name)\s*:\s*([^<\n]{2,60})`,
    String.raw`href="([^"]*(?:workers\.dev|r2\.dev|video-leech)[^"]*)"`,
    String.raw`<title>([^<]+)</title>`,
  ]) {
    const hits = [...new Set(b2.match(new RegExp(p, 'gi')) || [])].slice(0, 6);
    if (hits.length) { console.log(' PAT', p.slice(0, 50)); hits.forEach(h => console.log('  ', h.slice(0, 130))); }
  }
} else {
  console.log('\n(no driveseed link on modpro page — inspect alternatives above)');
}

// 3. skydrop page (vegadrive own-host) — direct?
const rs = await get('https://one.vegadrive.me/d/Nk6zyrnQlRm8YWSq8ZsOtztqdUcjhYAcism1b4wcrmj8jjoo/skydrop', 'https://one.vegadrive.me/s/Nk6zyrnQlRm8YWSq8ZsOtztqdUcjhYAcism1b4wcrmj8jjoo');
const bs = String(rs.body || '');
console.log('\n== skydrop page:', rs.statusCode, 'len', bs.length);
for (const p of [
  String.raw`href="(https?://[^"]*(?:download|dl|direct|file)[^"]*)"`,
  String.raw`(?:https?:)?//[^"'\s<>]*(?:skydrop|download)[^"'\s<>]*\.(?:mp4|mkv)[^"'\s<>]*`,
  String.raw`<title>([^<]+)</title>`,
  String.raw`(?:src|data-src)="([^"]*(?:embed|player|video)[^"]*)"`,
]) {
  const hits = [...new Set(bs.match(new RegExp(p, 'gi')) || [])].slice(0, 6);
  if (hits.length) { console.log(' PAT', p.slice(0, 50)); hits.forEach(h => console.log('  ', h.slice(0, 130))); }
}
