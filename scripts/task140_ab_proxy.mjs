// Task 140 — A/B: movie vs series token through the LOCAL proxy, referer vs referer+origin
const BASE = 'http://127.0.0.1:7140';
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function akGet(url) {
  const res = await gotScraping.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' }, timeout: { request: 25000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
async function freshToken(path) {
  const search = await akGet(`https://anikage.cc/api/media/anime/search?q=${path}&limit=5`);
  const slug = search?.data?.[0]?.slug;
  const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=koto`);
  return src?.sources?.[0]?.url;
}
async function viaProxy(token, withOrigin) {
  const p = new URL('/proxy', BASE);
  p.searchParams.set('url', `https://og.bakayaro.live/m3u8/${token}`);
  p.searchParams.set('referer', 'https://anikage.cc/');
  if (withOrigin) p.searchParams.set('origin', 'https://anikage.cc');
  const res = await fetch(p.href, { signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  return `${res.status} EXTM3U=${text.trimStart().startsWith('#EXTM3U')} ${text.slice(0, 30).replace(/\s+/g, ' ')}`;
}
for (const [label, q] of [['series-frieren', 'frieren'], ['movie-yourname', 'your%20name']]) {
  const token = await freshToken(q);
  console.log(`${label} referer-only :`, token ? await viaProxy(token, false) : 'no token');
  const token2 = await freshToken(q);
  console.log(`${label} referer+origin:`, token2 ? await viaProxy(token2, true) : 'no token');
}
