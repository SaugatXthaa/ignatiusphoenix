// Task 140 — isolate the anikage movie-card 403: direct fetch with headers
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function akGet(url) {
  const res = await gotScraping.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' }, timeout: { request: 25000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
// Your Name slug via search
const search = await akGet('https://anikage.cc/api/media/anime/search?q=your%20name&limit=5');
console.log('search results:', (search?.data || []).map(r => `${r.slug}(${r.title?.english})`).slice(0, 4).join(', '));
const slug = search?.data?.[0]?.slug;
for (const provider of ['koto', 'kiwi', 'wave', 'dib']) {
  const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=${provider}`);
  const token = src?.sources?.[0]?.url;
  const isHls = src?.sources?.[0]?.isM3U8 !== false;
  if (!token) { console.log(`${provider}: no token`); continue; }
  const streamUrl = `https://og.bakayaro.live${isHls ? '/m3u8/' : '/stream/'}${token}`;
  // direct with Referer only (proxy-equivalent), via got-scraping
  const res = await gotScraping.get(streamUrl, { headers: { 'User-Agent': UA, 'Accept': '*/*', 'Referer': 'https://anikage.cc/' }, timeout: { request: 20000 }, throwHttpErrors: false });
  const body = res.body.toString();
  console.log(`${provider}: direct ${res.statusCode} EXTM3U=${body.trimStart().startsWith('#EXTM3U')} len=${body.length} ${body.slice(0, 40).replace(/\s+/g, ' ')}`);
}
