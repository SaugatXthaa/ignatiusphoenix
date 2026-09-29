// Task 140 — animo master with the /proxy's EXACT playtime header set
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function gsGet(url, headers) {
  const res = await gotScraping.get(url, { headers, timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  return { status: res.statusCode, text: res.body.toString() };
}
const EMBED_HEADERS = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.7' };
const embedUrl = 'https://cdn.4animo.xyz/embed/a-1/4439/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
const page = await gsGet(embedUrl, EMBED_HEADERS);
const tokenMatch = page.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
const srcRes = await gsGet(`https://cdn.4animo.xyz/stream/getSources?t=${tokenMatch[1]}`, { 'User-Agent': UA, 'Accept': '*/*', 'Referer': embedUrl });
const masterPath = JSON.parse(srcRes.text)?.sources?.[0]?.file;
const masterUrl = masterPath.startsWith('http') ? masterPath : `https://cdn.4animo.xyz/${masterPath.replace(/^\/+/, '')}`;

// /proxy playtime set: got-scraping, UA + Accept + Referer (+ Range)
for (const [label, headers] of [
  ['UA+Accept+Referer(embed)', { 'User-Agent': UA, 'Accept': '*/*', 'Referer': embedUrl }],
  ['UA+Referer(embed)', { 'User-Agent': UA, 'Referer': embedUrl }],
  ['UA+Accept+Referer(site)', { 'User-Agent': UA, 'Accept': '*/*', 'Referer': 'https://4animo.xyz/' }],
  ['UA only', { 'User-Agent': UA }],
]) {
  const out = await fetch(masterUrl, { headers, signal: AbortSignal.timeout(20000) }).then(async r => `${r.status} EXTM3U=${(await r.text()).trimStart().startsWith('#EXTM3U')}`).catch(e => e.message);
  console.log(`${label}: ${out}`);
}
