#!/usr/bin/env node
// Task 570 — imdb.su va_src.php measurement: what src does the player get?
// Follow the chain like the browser would (same-origin cookies kept).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const jar = [];
const get = async (url, hdrs = {}) => {
  const cookie = jar.join('; ');
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}), ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
  });
  const sc = r.headers['set-cookie'];
  const flat = (Array.isArray(sc) ? sc : sc ? [sc] : []).map((c) => String(c).split(';')[0]);
  for (const f of flat) if (!jar.includes(f)) jar.push(f);
  return r;
};

// 1. touch the embed page first (cookies)
const page = await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
console.log('embed page:', page.statusCode, 'cookies:', jar.length);

// 2. call va_src.php like the wrapper JS does
const api = 'https://imdb.su/embed/va_src.php?path=%2Fembed%2Fmovie%2Ftt1375666';
const r = await get(api, { Referer: 'https://imdb.su/embed/movie/tt1375666', Accept: '*/*' });
console.log('va_src:', r.statusCode, String(r.body || '').replace(/\s+/g, ' ').slice(0, 600));

// 3. also try the TV shape
const tvType = await get('https://imdb.su/api/type?id=tt0959621', { Accept: 'application/json' });
console.log('\ntype tt0959621 (GoT):', tvType.statusCode, String(tvType.body || '').slice(0, 60));
const page2 = await get('https://imdb.su/embed/tv/tt0959621/1/1', { Referer: 'https://imdb.su/' });
console.log('tv embed page:', page2.statusCode, String(page2.body || '').length, 'B');
const m2 = String(page2.body || '').match(/data-api="([^"]+)"/);
console.log('tv data-api:', m2 ? m2[1] : '(none)');
if (m2) {
  const r2 = await get('https://imdb.su' + m2[1], { Referer: 'https://imdb.su/embed/tv/tt0959621/1/1', Accept: '*/*' });
  console.log('tv va_src:', r2.statusCode, String(r2.body || '').replace(/\s+/g, ' ').slice(0, 600));
}
