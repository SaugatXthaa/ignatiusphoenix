// Task 140 — does megg (MP4) actually SERVE via og.bakayaro.live/stream/{token}?
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';
async function akGet(url) {
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' },
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
const search = await akGet('https://anikage.cc/api/media/anime/search?q=frieren&limit=5');
const slug = search?.data?.[0]?.slug;
const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=megg`);
const token = src?.sources?.[0]?.url;
console.log(`megg token len=${token?.length}`);
if (token) {
  const S_HEADERS = { 'User-Agent': UA, 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc' };
  const res = await fetch(`https://og.bakayaro.live/stream/${token}`, { headers: S_HEADERS, signal: AbortSignal.timeout(25000) });
  console.log(`megg /stream/: ${res.status} ct=${res.headers.get('content-type')} len=${res.headers.get('content-length')}`);
  const reader = res.body.getReader();
  const { value } = await reader.read();
  await reader.cancel().catch(() => {});
  console.log(`first bytes: ${value ? Array.from(value.slice(0, 12)).join(',') : 'none'}`);
}
