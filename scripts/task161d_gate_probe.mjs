#!/usr/bin/env node
// Task 161d — can we get past the movielinkbd content-page 403 (cookie/TLS
// variants)? + verhdlink 403-vs-alive settlement with the same treatments.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { gotScraping } = require('../node_modules/got-scraping/dist/index.js').default ? {} : {};
// simpler: dynamic import below

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MLB_CONTENT = 'https://we3rmb.movielinkbd.pw/movie/mKs_lu43nqhwobdtyf53t2udow6yd4';
const MLB_SEARCH = 'https://we3rmb.movielinkbd.pw/search?q=Inception';
const VHL = 'https://verhdlink.cam/movie/tt1375666';

const { gotScraping: gs } = await import('got-scraping');

function summarize(tag, r, bodySnip = false) {
  console.log(`  [${tag}] HTTP ${r.statusCode} bytes=${r.body?.length ?? 0} (${r.timings?.phases?.total ?? '?'}ms) server=${r.headers?.server || '-'} cf-ray=${(r.headers?.['cf-ray'] || '-').slice(0, 12)}`);
  if (bodySnip && r.body && r.body.length < 800) console.log(`     body: ${String(r.body).slice(0, 300).replace(/\s+/g, ' ')}`);
  else if (bodySnip && r.body) console.log(`     body head: ${String(r.body).slice(0, 200).replace(/\s+/g, ' ')}`);
}

console.log('== movielinkbd content-page access variants ==');
// A) got-scraping plain (browser TLS, no cookie)
try {
  const r = await gs.get(MLB_CONTENT, { headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
  summarize('A got plain', r, true);
} catch (e) { console.log('  [A got plain] ERR', String(e?.message || e).slice(0, 80)); }

// B) cookie round-trip: homepage → capture cookies → content page with cookies + referer
try {
  const home = await gs.get('https://we3rmb.movielinkbd.pw/', {
    headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  const setCookies = [].concat(home.headers['set-cookie'] || []);
  const jar = setCookies.map((c) => c.split(';')[0]).join('; ');
  console.log(`  [B] homepage HTTP ${home.statusCode} bytes=${home.body?.length} cookies: ${jar ? jar.slice(0, 120) : 'NONE'}`);
  const r = await gs.get(MLB_CONTENT, {
    headers: { 'User-Agent': UA, ...(jar && { Cookie: jar }), Referer: MLB_SEARCH, Accept: 'text/html,application/xhtml+xml' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  summarize('B got cookie+referer', r, true);
  if (r.statusCode === 200 && r.body?.includes('mlbdInlinePlayerData')) {
    console.log('  ✅ COOKIE ROUND-TRIP UNLOCKS CONTENT PAGE — RE-ABLE');
  }
} catch (e) { console.log('  [B] ERR', String(e?.message || e).slice(0, 80)); }

// C) search-first cookie jar (cookie from the search page itself)
try {
  const se = await gs.get(MLB_SEARCH, { headers: { 'User-Agent': UA }, timeout: { request: 15000 }, throwHttpErrors: false, http2: false });
  const setCookies = [].concat(se.headers['set-cookie'] || []);
  const jar = setCookies.map((c) => c.split(';')[0]).join('; ');
  console.log(`  [C] search HTTP ${se.statusCode} cookies: ${jar ? jar.slice(0, 120) : 'NONE'}`);
  if (jar) {
    const r = await gs.get(MLB_CONTENT, {
      headers: { 'User-Agent': UA, Cookie: jar, Referer: MLB_SEARCH, Accept: 'text/html' },
      timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
    });
    summarize('C got search-cookie', r, true);
    if (r.statusCode === 200 && r.body?.includes('mlbdInlinePlayerData')) console.log('  ✅ SEARCH-COOKIE UNLOCKS CONTENT PAGE');
  }
} catch (e) { console.log('  [C] ERR', String(e?.message || e).slice(0, 80)); }

console.log('\n== verhdlink access variants ==');
// D) got-scraping plain
try {
  const r = await gs.get(VHL, { headers: { 'User-Agent': UA }, timeout: { request: 18000 }, throwHttpErrors: false, http2: false });
  summarize('D got plain', r, true);
  if (r.statusCode === 200) console.log('  mirrors:', (String(r.body).match(/data-link=/g) || []).length);
} catch (e) { console.log('  [D got plain] ERR', String(e?.message || e).slice(0, 80)); }

// E) homepage cookie + referer
try {
  const home = await gs.get('https://verhdlink.cam/', { headers: { 'User-Agent': UA }, timeout: { request: 18000 }, throwHttpErrors: false, http2: false });
  const setCookies = [].concat(home.headers['set-cookie'] || []);
  const jar = setCookies.map((c) => c.split(';')[0]).join('; ');
  console.log(`  [E] homepage HTTP ${home.statusCode} bytes=${home.body?.length} cookies: ${jar ? jar.slice(0, 120) : 'NONE'}`);
  if (home.statusCode === 200 && jar) {
    const r = await gs.get(VHL, {
      headers: { 'User-Agent': UA, Cookie: jar, Referer: 'https://verhdlink.cam/', Accept: 'text/html' },
      timeout: { request: 18000 }, throwHttpErrors: false, http2: false,
    });
    summarize('E got cookie+referer', r, true);
    if (r.statusCode === 200) console.log('  mirrors:', (String(r.body).match(/data-link=/g) || []).length);
  }
} catch (e) { console.log('  [E] ERR', String(e?.message || e).slice(0, 80)); }
