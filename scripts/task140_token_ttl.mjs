// Task 140 — measure movie-token LIFETIME for both sources (mint → fetch at +1s/+6s/+16s/+30s)
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function akGet(url) {
  const res = await gotScraping.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' }, timeout: { request: 25000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── AniKage movie token lifetime ──
const search = await akGet('https://anikage.cc/api/media/anime/search?q=your%20name&limit=5');
const slug = search?.data?.[0]?.slug;
const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=koto`);
const token = src?.sources?.[0]?.url;
const t0 = Date.now();
if (token) {
  for (const delay of [0, 5000, 10000, 20000]) {
    await sleep(delay === 0 ? 0 : delay - (Date.now() - t0 - [0,5000,10000,20000][[0,5000,10000,20000].indexOf(delay)-1] || 0));
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    try {
      const res = await fetch(`https://og.bakayaro.live/m3u8/${token}`, { headers: { 'Referer': 'https://anikage.cc/' }, signal: AbortSignal.timeout(15000) });
      const text = await res.text();
      console.log(`anikage movie token @+${elapsed}s: ${res.status} EXTM3U=${text.trimStart().startsWith('#EXTM3U')} ${res.status !== 200 ? text.slice(0, 30) : ''}`);
      if (res.status !== 200) break;
    } catch (e) { console.log(`@+${elapsed}s FAIL ${e.message}`); break; }
  }
}
