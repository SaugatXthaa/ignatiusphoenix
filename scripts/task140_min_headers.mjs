// Task 140 — measure the MINIMAL header sets for AnimeDirect-style routing:
//   1. bakayaro m3u8: Referer ONLY (no Origin)?
//   2. 4animo master /p?t=: static root referer (https://cdn.4animo.xyz/)?
//      and referer-only (no UA tricks, Chrome/131 like the proxy sends)?
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');
const UA_GS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function gsGet(url, headers) {
  const res = await gotScraping.get(url, {
    headers, timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString() };
}

// ── fresh AniKage token ──
const akHeaders = { 'User-Agent': UA_GS, 'Accept': 'application/json, text/plain, */*', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc', 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' };
const search = await gsGet('https://anikage.cc/api/media/anime/search?q=frieren&limit=5', akHeaders);
const slug = JSON.parse(search.text)?.data?.[0]?.slug;
const src = await gsGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=koto`, akHeaders);
const akToken = JSON.parse(src.text)?.sources?.[0]?.url;
console.log(`ak token ok: ${!!akToken}`);

// 1. Referer ONLY
const r1 = await fetch(`https://og.bakayaro.live/m3u8/${akToken}`, {
  headers: { 'Referer': 'https://anikage.cc/' }, signal: AbortSignal.timeout(20000),
}).then(r => r.status).catch(e => e.message);
console.log(`bakayaro Referer-only: ${r1}`);

// 1b. Origin ONLY
const r2 = await fetch(`https://og.bakayaro.live/m3u8/${akToken}`, {
  headers: { 'Origin': 'https://anikage.cc' }, signal: AbortSignal.timeout(20000),
}).then(r => r.status).catch(e => e.message);
console.log(`bakayaro Origin-only: ${r2}`);

// 1c. Referer + Origin (both) — the known-good
const r3 = await fetch(`https://og.bakayaro.live/m3u8/${akToken}`, {
  headers: { 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc' }, signal: AbortSignal.timeout(20000),
}).then(async r => `${r.status} EXTM3U=${(await r.text()).trimStart().startsWith('#EXTM3U')}`).catch(e => e.message);
console.log(`bakayaro Referer+Origin: ${r3}`);

// ── fresh Animo token ──
const EMBED_HEADERS = { 'User-Agent': UA_GS, 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.7' };
const embedUrl = 'https://cdn.4animo.xyz/embed/a-1/4439/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
const page = await gsGet(embedUrl, EMBED_HEADERS);
const tokenMatch = page.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
console.log(`animo token ok: ${!!tokenMatch}`);
if (tokenMatch) {
  const srcRes = await gsGet(`https://cdn.4animo.xyz/stream/getSources?t=${tokenMatch[1]}`, { 'User-Agent': UA_GS, 'Accept': '*/*', 'Referer': embedUrl });
  const masterPath = JSON.parse(srcRes.text)?.sources?.[0]?.file;
  const masterUrl = masterPath.startsWith('http') ? masterPath : `https://cdn.4animo.xyz/${masterPath.replace(/^\/+/, '')}`;
  // 2a. static root referer, no embed path
  const a1 = await fetch(masterUrl, { headers: { 'Referer': 'https://cdn.4animo.xyz/' }, signal: AbortSignal.timeout(20000) }).then(async r => `${r.status} EXTM3U=${(await r.text()).trimStart().startsWith('#EXTM3U')}`).catch(e => e.message);
  console.log(`animo master root-referer: ${a1}`);
  // 2b. site referer (https://4animo.xyz/)
  const a2 = await fetch(masterUrl, { headers: { 'Referer': 'https://4animo.xyz/' }, signal: AbortSignal.timeout(20000) }).then(async r => `${r.status} EXTM3U=${(await r.text()).trimStart().startsWith('#EXTM3U')}`).catch(e => e.message);
  console.log(`animo master site-referer: ${a2}`);
  // 2c. per-embed referer (known-good)
  const a3 = await fetch(masterUrl, { headers: { 'Referer': embedUrl }, signal: AbortSignal.timeout(20000) }).then(async r => `${r.status} EXTM3U=${(await r.text()).trimStart().startsWith('#EXTM3U')}`).catch(e => e.message);
  console.log(`animo master embed-referer: ${a3}`);
}
