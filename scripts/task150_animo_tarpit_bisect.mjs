// Task 150 — bisect the Animo /p tarpit: which header delta makes
// prod's /proxy hang while the source's gsGet 200s instantly?
// Sandboxed on a FRESH sandbox-minted master (fresh token per request group).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');

const CDN = 'https://cdn.4animo.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const EMBED_HEADERS = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.7' };

async function gsGet(url, headers, timeoutMs = 20000) {
  const res = await gotScraping.get(url, { headers, timeout: { request: timeoutMs }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  return { status: res.statusCode, text: res.body.toString() };
}
// EXACT replica of the /proxy route's fetch shape (minimal override headers)
async function proxyStyleGet(url, headers, timeoutMs = 30000) {
  const res = await gotScraping.get(url, { headers, timeout: { request: timeoutMs }, throwHttpErrors: false, isStream: true });
  // read first chunk only, then destroy — we only need the status/first bytes
  const chunks = [];
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    res.on('data', (c) => { chunks.push(c); if (chunks.reduce((a, b) => a + b.length, 0) > 200) { clearTimeout(timer); resolve(); } });
    res.on('end', resolve);
    res.on('error', resolve);
  });
  try { res.destroy(); } catch {}
  return { status: res.statusCode, text: Buffer.concat(chunks).toString() };
}

// mint a fresh chain
const EP = Number(process.argv[2] || 4439);
const embedUrl = `${CDN}/embed/a-1/${EP}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1`;
const emb = await gsGet(embedUrl, EMBED_HEADERS);
const tm = emb.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
if (!tm) { console.log('no token'); process.exit(1); }
const reqH = { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
const src = await gsGet(`${CDN}/stream/getSources?t=${tm[1]}`, reqH);
let masterPath; try { masterPath = JSON.parse(src.text)?.sources?.[0]?.file; } catch {}
if (!masterPath) { console.log('no master', src.status, src.text.slice(0, 80)); process.exit(1); }
const master = masterPath.startsWith('http') ? masterPath : `${CDN}${masterPath}`;
console.log('fresh master minted:', master.slice(0, 70) + '…');

const t0 = Date.now();
const dt = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// 1. full gsGet headers (validation fingerprint) — control
const r1 = await proxyStyleGet(master, { ...reqH }, 20000).catch((e) => ({ status: 0, text: `ERR ${e.message.slice(0, 60)}` }));
console.log(`1. gsGet full header set (Sec-Fetch trio + full UA): ${r1.status} m3u8=${r1.text.trim().startsWith('#EXTM3U')} @${dt()}`);

// 2. EXACT /proxy minimal set: UA + Accept + Referer (no Sec-Fetch, no Range)
const r2 = await proxyStyleGet(master, { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl }, 30000).catch((e) => ({ status: 0, text: `ERR ${e.message.slice(0, 60)}` }));
console.log(`2. /proxy minimal set (UA+Accept+Referer only):      ${r2.status} ${r2.status !== 200 ? 'body=' + r2.text.slice(0, 40) : 'm3u8=' + r2.text.trim().startsWith('#EXTM3U')} @${dt()}`);

// 3. minimal set + Range bytes=0- (the non-forceHls /proxy behavior)
const r3 = await proxyStyleGet(master, { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl, Range: 'bytes=0-' }, 30000).catch((e) => ({ status: 0, text: `ERR ${e.message.slice(0, 60)}` }));
console.log(`3. minimal set + Range bytes=0-:                     ${r3.status} ${r3.status !== 200 ? 'body=' + r3.text.slice(0, 40) : 'm3u8=' + r3.text.trim().startsWith('#EXTM3U')} @${dt()}`);
