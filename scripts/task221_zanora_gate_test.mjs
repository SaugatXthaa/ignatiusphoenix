// Task 221: find what headers zanora m3u8-proxy needs
const url = 'https://beta.zanora.xyz/m3u8-proxy?url=AVCwjQ-g6qZrTSu_TGOKJPiY5_QSFTokFcPVakpVBgZLxCGeaDy'; // truncated sample OK for gate probing? NO — need full. Read from JSON:
import { readFileSync } from 'fs';
const d = JSON.parse(readFileSync('/tmp/al_test2.json', 'utf8'));
const fullUrl = d.results[0].url;
console.log('url len:', fullUrl.length);

const variants = [
  ['no headers', {}],
  ['UA only', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' }],
  ['UA+Referer', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Referer: 'https://animelover.site/' }],
  ['UA+Referer+Origin', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Referer: 'https://animelover.site/', Origin: 'https://animelover.site' }],
  ['UA+Referer+Origin+Accept', { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Referer: 'https://animelover.site/', Origin: 'https://animelover.site', Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9' }],
];
for (const [label, headers] of variants) {
  try {
    const r = await fetch(fullUrl, { headers, signal: AbortSignal.timeout(15000) });
    const body = await r.text();
    console.log(`[${label}] ${r.status} m3u8=${body.includes('#EXTM3U')} len=${body.length} body=${body.slice(0, 60).replace(/\n/g, ' ')}`);
  } catch (e) { console.log(`[${label}] ERR ${e.message.slice(0, 60)}`); }
}

// got-scraping chrome fingerprint too
try {
  const { gotScraping } = await import('got-scraping');
  const r = await gotScraping({ url: fullUrl, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] }, headers: { Referer: 'https://animelover.site/' }, throwHttpErrors: false, timeout: { request: 15000 } });
  console.log(`[got-scraping chrome] ${r.statusCode} m3u8=${String(r.body).includes('#EXTM3U')} len=${String(r.body).length}`);
} catch (e) { console.log('[got-scraping] ERR', e.message.slice(0, 80)); }
