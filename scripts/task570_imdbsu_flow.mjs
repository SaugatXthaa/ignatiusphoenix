#!/usr/bin/env node
// Task 570 — imdb.su full browser-flow simulation with persistent cookie jar.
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
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: true,
    http2: true,
  });
  absorb(r);
  return r;
};

// full browser flow
console.log('step 1: home');
const h = await get('https://imdb.su/');
console.log(' ', h.statusCode, 'jar:', cookieHeader().slice(0, 120));
console.log('step 2: embed movie page');
const e = await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
console.log(' ', e.statusCode, 'jar:', cookieHeader().slice(0, 160));
console.log('step 3: va_src.php (same-origin fetch shape)');
const a = await get('https://imdb.su/embed/va_src.php?path=%2Fembed%2Fmovie%2Ftt1375666', {
  Referer: 'https://imdb.su/embed/movie/tt1375666',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'X-Requested-With': 'XMLHttpRequest',
  'Cache-Control': 'no-store',
});
const ab = String(a.body || '');
console.log(' ', a.statusCode, 'ct:', String(a.headers['content-type'] || '').slice(0, 40), 'len:', ab.length);
console.log('  head:', ab.replace(/\s+/g, ' ').slice(0, 200));
// maybe it IS json inside html? check
if (!ab.trim().startsWith('{') && !ab.trim().startsWith('[')) {
  const jm = ab.match(/\{[\s\S]{0,400}src[\s\S]{0,400}\}/);
  console.log('  json-in-html?', jm ? jm[0].slice(0, 300) : 'none');
}
console.log('final jar:', cookieHeader().slice(0, 200));

// also: asb.html probe (the bot-check target)
const asb = await get('https://imdb.su/asb.html?_=1790806026&ref=imdb.su', { Referer: 'https://imdb.su/embed/movie/tt1375666' });
console.log('asb.html:', asb.statusCode, String(asb.body || '').replace(/\s+/g, ' ').slice(0, 300));
