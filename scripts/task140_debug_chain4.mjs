// Task 140 — complete Animo chain with got-scraping everywhere + header-free playability checks
import { createRequire } from 'module';
const { gotScraping } = await import('got-scraping');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

async function gsGet(url, headers, asJson = false) {
  const res = await gotScraping.get(url, {
    headers, timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  return { status: res.statusCode, text: res.body.toString() };
}

// ===== ANIMO full chain (embed a-1 / Frieren E1 / sub) =====
const embedUrl = 'https://cdn.4animo.xyz/embed/a-1/4439/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1';
const EMBED_HEADERS = {
  'User-Agent': UA,
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.7',
};
const page = await gsGet(embedUrl, EMBED_HEADERS);
const tokenMatch = page.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
console.log(`embed page: ${page.status} token=${tokenMatch ? 'FOUND' : 'none'}`);

if (tokenMatch) {
  const reqHeaders = { 'User-Agent': UA, 'Accept': '*/*', 'Referer': embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
  const src = await gsGet(`https://cdn.4animo.xyz/stream/getSources?t=${tokenMatch[1]}`, reqHeaders);
  console.log(`getSources: ${src.status} len=${src.text.length} body-start=${src.text.slice(0, 60).replace(/\s+/g, ' ')}`);
  if (src.status === 200 && !src.text.includes('invalid token')) {
    try {
      const parsed = JSON.parse(src.text);
      const master = parsed?.sources?.[0]?.file;
      console.log(`master: ${String(master).slice(0, 140)}`);
      const tracks = (parsed.tracks || []).filter(t => t.file && !/thumbnail/i.test(t.kind || ''));
      console.log(`subtitle tracks: ${tracks.length} → ${JSON.stringify(tracks.slice(0, 3)).slice(0, 300)}`);
      if (master) {
        const masterUrl = master.startsWith('http') ? master : `https://cdn.4animo.xyz/${master.replace(/^\/+/, '')}`;
        const m = await gsGet(masterUrl, reqHeaders);
        console.log(`master fetch: ${m.status} EXTM3U=${m.text.trim().startsWith('#EXTM3U')}`);
        console.log(`  ${m.text.slice(0, 300).replace(/\s+/g, ' | ')}`);
        // header-free check: can a player fetch it with no Referer?
        const plain = await fetch(masterUrl, { signal: AbortSignal.timeout(20000) });
        const plainText = await plain.text();
        console.log(`header-free fetch: ${plain.status} EXTM3U=${plainText.trim().startsWith('#EXTM3U')}`);
      }
    } catch (e) { console.log(`parse fail: ${e.message}`); }
  }
}

// ===== ANIKAGE bakayaro header-free check =====
console.log('\n===== ANIKAGE bakayaro header-free =====');
async function akGet(url) {
  const res = await gotScraping.get(url, {
    headers: {
      'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
      'Referer': 'https://anikage.cc/', 'Origin': 'https://anikage.cc',
      'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin',
    },
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
  });
  try { return JSON.parse(res.body.toString()); } catch { return null; }
}
const search = await akGet('https://anikage.cc/api/media/anime/search?q=frieren&limit=5');
const slug = search?.data?.[0]?.slug;
const src = await akGet(`https://anikage.cc/api/media/anime/${slug}/episodes/1/sources?lang=sub&provider=koto`);
const token = src?.sources?.[0]?.url;
if (token) {
  const plain = await fetch(`https://og.bakayaro.live/m3u8/${token}`, { signal: AbortSignal.timeout(25000) });
  const text = await plain.text();
  console.log(`bakayaro m3u8 header-free: ${plain.status} EXTM3U=${text.trim().startsWith('#EXTM3U')}`);
  // segment from variant playlist — check playability of first media segment
  const lines = text.split('\n').filter(l => l && !l.startsWith('#'));
  if (lines[0]) {
    const segUrl = lines[0].trim();
    console.log(`variant: ${segUrl.slice(0, 120)}`);
    const vPlain = await fetch(segUrl, { signal: AbortSignal.timeout(25000) });
    const vText = await vPlain.text();
    const firstSeg = vText.split('\n').filter(l => l && !l.startsWith('#'))[0];
    console.log(`variant header-free: ${vPlain.status} EXTM3U=${vText.trim().startsWith('#EXTM3U')}`);
    if (firstSeg) {
      const seg = await fetch(firstSeg.trim(), { signal: AbortSignal.timeout(25000) });
      console.log(`segment header-free: ${seg.status} ct=${seg.headers.get('content-type')}`);
      const reader = seg.body.getReader();
      const { value } = await reader.read();
      await reader.cancel().catch(() => {});
      console.log(`  first bytes: ${value ? Array.from(value.slice(0, 4)).join(',') : 'none'} (expect 71,71,83,70 or 47 for TS/GS)`);
    }
  }
}
