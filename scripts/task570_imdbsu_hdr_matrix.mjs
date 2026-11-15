#!/usr/bin/env node
// Task 570 — imdb.su va_src.php header-matrix: find the request shape that
// returns the {src} JSON like the wrapper's same-origin fetch.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const shapes = [
  ['bare+accept', {}],
  ['accept-json', { Accept: 'application/json' }],
  ['xhr', { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }],
  ['full-browser', {
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    'X-Requested-With': 'XMLHttpRequest',
    Referer: 'https://imdb.su/embed/movie/tt1375666',
    Origin: 'https://imdb.su',
    'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin',
  }],
];

const page = await gotScraping({
  url: 'https://imdb.su/embed/movie/tt1375666',
  headers: { 'User-Agent': UA },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 25000 },
});
const sc = page.headers['set-cookie'];
const flat = (Array.isArray(sc) ? sc : sc ? [sc] : []).map((c) => String(c).split(';')[0]);
console.log('embed:', page.statusCode, 'cookies:', JSON.stringify(flat));

for (const [name, hdrs] of shapes) {
  const r = await gotScraping({
    url: 'https://imdb.su/embed/va_src.php?path=%2Fembed%2Fmovie%2Ftt1375666',
    headers: { 'User-Agent': UA, ...(flat.length ? { Cookie: flat.join('; ') } : {}), ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 25000 }, followRedirect: false,
  });
  const body = String(r.body || '').replace(/\s+/g, ' ');
  const isJson = body.startsWith('{');
  console.log(`${name.padEnd(14)} ${r.statusCode} json=${isJson} ${body.slice(0, isJson ? 300 : 90)}`);
}
