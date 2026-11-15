#!/usr/bin/env node
// Task 570 — vaplayer.ru va_src: which host is the real player? + browser
// view of the full chain end-to-end (does the gate clear for real browsers?).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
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
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true, http2: true,
  });
  absorb(r);
  return r;
};

const w = await get('https://vaplayer.ru/embed/movie/27205');
const m = String(w.body || '').match(/data-api="([^"]+)"/);
console.log('data-api:', m ? m[1] : '(none)');
if (m) {
  const api = new URL(m[1].replace(/&amp;/g, '&'), 'https://vaplayer.ru/').href;
  const a = await get(api, { Referer: 'https://vaplayer.ru/embed/movie/27205', Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' });
  console.log('va_src:', a.statusCode, String(a.body || '').replace(/\s+/g, ' ').slice(0, 400));
}
