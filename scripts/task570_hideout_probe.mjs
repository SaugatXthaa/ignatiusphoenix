#!/usr/bin/env node
// Task 570 — anime.hideout.rip (new animelover domain): does the Task-483
// al_v cookie flow work? Probe the watch page + the /api/stream endpoints.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const BASE = 'https://anime.hideout.rip';
const jar = new Map();
const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const absorb = (r) => {
  const sc = r.headers['set-cookie'];
  for (const c of (Array.isArray(sc) ? sc : sc ? [sc] : [])) {
    const [pair] = String(c).split(';');
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
};
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...(jar.size ? { Cookie: cookieHeader() } : {}), ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true,
  });
  absorb(r);
  return r;
};

// 1. home
const h = await get(BASE + '/home');
console.log('home:', h.statusCode, String(h.body || '').length, 'B  jar:', cookieHeader().slice(0, 120));

// 2. bogus watch page (Task-483 flow: sets al_v)
const w = await get(BASE + '/watch/anime/episode-1', { Accept: 'text/html' });
console.log('watch page:', w.statusCode, String(w.body || '').length, 'B  jar:', cookieHeader().slice(0, 160));

// 3. check endpoint with cookie (AniList 151807 = Solo Leveling? ep 1)
const c = await get(`${BASE}/api/stream/check/151807/1`, { Accept: 'application/json', Referer: BASE + '/home' });
console.log('check:', c.statusCode, String(c.body || '').replace(/\s+/g, ' ').slice(0, 400));

// 4. site home structure — is it the same platform? (Laravel? blade?)
const b = String(h.body || '');
console.log('\nplatform hints:', {
  laravel: /laravel|csrf-token/i.test(b),
  anilist: /anilist|al_v/i.test(b),
  nextjs: /__NEXT_DATA__|next\.js/i.test(b),
  nuxt: /__NUXT__/i.test(b),
  vite: /vite|assets\/index/i.test(b),
});
const scripts = [...new Set([...b.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]))].slice(0, 8);
console.log('scripts:', JSON.stringify(scripts, null, 1));
const hrefs = [...new Set([...b.matchAll(/href="(\/(?:anime|watch|api)[^"]{0,70})"/g)].map((m) => m[1]))].slice(0, 15);
console.log('hrefs:', JSON.stringify(hrefs, null, 1));
