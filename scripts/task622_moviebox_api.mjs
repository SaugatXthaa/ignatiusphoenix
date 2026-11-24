// Task 622 — moviebox API recon: does the old API still answer, and what does
// the migrated site's own frontend call?
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');
const { gotScraping } = await import('got-scraping');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const API = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';

// 1. the token-mint endpoint the lane relies on
try {
  const r = await gotScraping.post(`${API}/subject/search-suggest`, {
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ keyword: 'a', perPage: 1 }),
    timeout: { request: 15000 }, throwHttpErrors: false,
  });
  console.log('search-suggest:', r.statusCode, 'x-user:', r.headers['x-user'] ? 'PRESENT' : 'absent', 'len:', r.body.length);
} catch (e) { console.log('search-suggest ERR:', String(e?.message || e).slice(0, 100)); }

// 2. follow the migrated site to find its frontend bundle and the API it calls
const { guardedProbeFetch: g } = { guardedProbeFetch: require_('../src/utils/guardedProbe.cjs').guardedProbeFetch };
async function get(url, referer) {
  const r = await g(url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*', ...(referer ? { Referer: referer } : {}) }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  return { status: r.status, url: r.url, body: await r.text() };
}
const site = await get('https://movie-box.co/');
console.log('site:', site.status, site.url, 'len', site.body.length);
const scripts = [...new Set([...site.body.matchAll(/(?:src|href)="(\/[^"]*\.(?:js|json)[^"]*)"/g)].map(m => m[1]))];
console.log('site scripts:', scripts.slice(0, 12));

for (const s of scripts.slice(0, 6)) {
  const u = new URL(s, site.url).href;
  const r = await get(u, site.url);
  const apis = [...new Set([...r.body.matchAll(/https?:\/\/[a-z0-9.-]+\.[a-z]{2,}\/[a-z0-9-]*(?:bff|api|h5)[a-z0-9/-]*/gi)].map(m => m[0]))];
  if (apis.length) console.log('APIs in', s.slice(0, 50), '->', apis.slice(0, 8));
}
