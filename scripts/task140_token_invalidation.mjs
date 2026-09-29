// Task 140 — does minting a NEW token invalidate the PREVIOUS one?
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function akGet(url) {
  const res = await gotScraping.get(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' }, timeout: { request: 25000 }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
async function mint(q, provider, lang = 'sub') {
  const search = await akGet(`https://anikage.cc/api/media/anime/search?q=${q}&limit=5`);
  const slug = search?.data?.[0]?.slug;
  const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=${lang}&provider=${provider}`);
  return src?.sources?.[0]?.url;
}
async function play(token) {
  const res = await fetch(`https://og.bakayaro.live/m3u8/${token}`, { headers: { 'Referer': 'https://anikage.cc/' }, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  return `${res.status} EXTM3U=${text.trimStart().startsWith('#EXTM3U')}`;
}
for (const [label, q] of [['MOVIE your-name', 'your%20name'], ['SERIES frieren', 'frieren']]) {
  const tA = await mint(q, 'koto');
  console.log(`${label}: A(koto) minted, play A → ${await play(tA)}`);
  const tB = await mint(q, 'kiwi');
  console.log(`${label}: B(kiwi) minted, play A again → ${await play(tA)}  | play B → ${await play(tB)}`);
  const tC = await mint(q, 'wave', 'dub');
  console.log(`${label}: C(wave/dub) minted, play A → ${await play(tA)} | play C → ${await play(tC)}`);
}
