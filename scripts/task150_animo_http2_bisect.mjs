import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { gotScraping } = await import('got-scraping');
const CDN = 'https://cdn.4animo.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function gsGet(url, headers, opts = {}, timeoutMs = 20000) {
  const res = await gotScraping.get(url, { headers, timeout: { request: timeoutMs }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] }, ...opts });
  return { status: res.statusCode, text: res.body.toString() };
}
const EP = Number(process.argv[2] || 4439);
const embedUrl = `${CDN}/embed/a-1/${EP}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1`;
const emb = await gsGet(embedUrl, { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' });
const tm = emb.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
const reqH = { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
const src = await gsGet(`${CDN}/stream/getSources?t=${tm[1]}`, reqH);
let masterPath; try { masterPath = JSON.parse(src.text)?.sources?.[0]?.file; } catch {}
const master = masterPath.startsWith('http') ? masterPath : `${CDN}${masterPath}`;
console.log('minted:', master.slice(0, 60) + '…');
// X1: http2 true (default) — expect 200 fast
let t0 = Date.now();
const r1 = await gsGet(master, reqH).catch(e => ({ status: 0, text: 'ERR ' + e.message.slice(0, 50) }));
console.log(`X1 http2 default: ${r1.status} m3u8=${r1.text.trim().startsWith('#EXTM3U')} @${((Date.now()-t0)/1000).toFixed(1)}s`);
if (r1.status === 200) console.log('--- master body ---\n' + r1.text.slice(0, 500));
// X2: http2 false (the /proxy forceHls shape) — expect TARPIT/timeout
t0 = Date.now();
const r2 = await gsGet(master, reqH, { http2: false }, 12000).catch(e => ({ status: 0, text: 'ERR ' + e.message.slice(0, 60) }));
console.log(`X2 http2 FALSE: ${r2.status} body=${r2.text.slice(0, 50).replace(/\n/g, '\\n')} @${((Date.now()-t0)/1000).toFixed(1)}s`);
