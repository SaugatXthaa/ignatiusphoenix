// Task 140 — verify og.bakayaro.live serves streams + Animo embed via got-scraping/curl
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

// ===== 1. AniKage: resolve a real token then hit og.bakayaro.live =====
async function akGet(url) {
  const res = await gotScraping.get(url, {
    headers: {
      'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9', 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc',
      'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin',
    },
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}

const search = await akGet('https://anikage.cc/api/media/anime/search?q=frieren&limit=5');
const slug = search?.data?.[0]?.slug;
console.log(`slug=${slug}`);
const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=koto`);
const token = src?.sources?.[0]?.url;
const subFile = src?.subtitles?.find(s => /english|eng/i.test(s.label || ''))?.file || src?.subtitles?.[0]?.file;
console.log(`token len=${token?.length}, subFile len=${subFile?.length}`);

const S_HEADERS = { 'User-Agent': UA, 'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc' };

// m3u8 stream via og.bakayaro.live
try {
  const res = await fetch(`https://og.bakayaro.live/m3u8/${token}`, { headers: S_HEADERS, signal: AbortSignal.timeout(25000) });
  const text = await res.text();
  console.log(`\n[bakayaro m3u8] ${res.status} ct=${res.headers.get('content-type')}`);
  console.log(`  ${text.slice(0, 400).replace(/\s+/g, ' | ')}`);
} catch (e) { console.log(`[bakayaro m3u8] FAIL: ${e.message}`); }

// subtitle via og.bakayaro.live
if (subFile) {
  try {
    const res = await fetch(`https://og.bakayaro.live/stream/${subFile}`, { headers: S_HEADERS, signal: AbortSignal.timeout(25000) });
    const text = await res.text();
    console.log(`\n[bakayaro subtitle] ${res.status} ct=${res.headers.get('content-type')} len=${text.length}`);
    console.log(`  ${text.slice(0, 200).replace(/\s+/g, ' | ')}`);
  } catch (e) { console.log(`[bakayaro subtitle] FAIL: ${e.message}`); }
}

// ===== 2. Animo embed via got-scraping =====
console.log('\n===== ANIMO embed via got-scraping =====');
const embedUrl = 'https://cdn.4animo.xyz/embed/a-1/4439/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
for (const variant of ['no-referer', 'with-referer']) {
  try {
    const headers = {
      'User-Agent': UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.7',
      ...(variant === 'with-referer' ? { 'Referer': 'https://4animo.xyz/', 'Origin': 'https://4animo.xyz' } : {}),
    };
    const res = await gotScraping.get(embedUrl, {
      headers, timeout: { request: 25000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const text = res.body.toString();
    const tokenMatch = text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
    console.log(`[${variant}] ${res.statusCode} len=${text.length} token=${tokenMatch ? 'FOUND' : 'none'}`);
    if (res.statusCode === 403) console.log(`  ${text.slice(0, 100).replace(/\s+/g, ' ')}`);
    if (tokenMatch) {
      // getSources
      const reqHeaders = { 'User-Agent': UA, 'Accept': '*/*', 'Referer': embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
      const srcRes = await fetch(`https://cdn.4animo.xyz/stream/getSources?t=${tokenMatch[1]}`, { headers: reqHeaders, signal: AbortSignal.timeout(20000) });
      const body = await srcRes.text();
      console.log(`  getSources: ${srcRes.status} len=${body.length}`);
      if (srcRes.ok) {
        try {
          const parsed = JSON.parse(body);
          const master = parsed?.sources?.[0]?.file;
          console.log(`  master: ${String(master).slice(0, 120)}`);
          console.log(`  tracks: ${JSON.stringify((parsed.tracks || []).slice(0, 2)).slice(0, 250)}`);
          if (master) {
            const masterUrl = master.startsWith('http') ? master : `https://cdn.4animo.xyz/${master.replace(/^\/+/, '')}`;
            const mRes = await fetch(masterUrl, { headers: reqHeaders, signal: AbortSignal.timeout(20000) });
            const mText = await mRes.text();
            console.log(`  master fetch: ${mRes.status} starts-with-EXTM3U=${mText.trim().startsWith('#EXTM3U')}`);
            console.log(`  ${mText.slice(0, 250).replace(/\s+/g, ' | ')}`);
          }
        } catch (e) { console.log(`  parse fail: ${e.message}; body=${body.slice(0, 150)}`); }
      }
      break;
    }
  } catch (e) { console.log(`[${variant}] FAIL: ${e.message}`); }
}
