import { createRequire } from 'node:module';
const require = createRequire('/home/z/my-project/phoenix-analysis/scripts/x.cjs');
const { gotScraping } = await import('got-scraping');
const CDN = 'https://cdn.4animo.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
async function gsGet(url, headers, timeoutMs = 20000) {
  const res = await gotScraping.get(url, { headers, timeout: { request: timeoutMs }, throwHttpErrors: false, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] } });
  return { status: res.statusCode, text: res.body.toString() };
}
const EP = Number(process.argv[2] || 4439);
const embedUrl = `${CDN}/embed/a-1/${EP}/sub?k=1&autoPlay=1&skipIntro=1&skipOutro=1`;
const emb = await gsGet(embedUrl, { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' });
const tm = emb.text.match(/getSources\?t=([A-Za-z0-9_.-]+)/);
const reqH = { 'User-Agent': UA, Accept: '*/*', Referer: embedUrl, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' };
const src = await gsGet(`${CDN}/stream/getSources?t=${tm[1]}`, reqH);
let masterPath; try { masterPath = JSON.parse(src.text)?.sources?.[0]?.file; } catch {}
const master = masterPath.startsWith('http') ? masterPath : `${CDN}${masterPath}`;
let t0 = Date.now();
const m1 = await gsGet(master, reqH);
console.log(`master#1: ${m1.status} m3u8=${m1.text.trim().startsWith('#EXTM3U')} @${((Date.now()-t0)/1000).toFixed(1)}s`);
const varLine = m1.text.split('\n').map(l=>l.trim()).filter(l=>l && !l.startsWith('#'))[0];
if (varLine) {
  t0 = Date.now();
  const v1 = await gsGet(varLine, reqH);
  console.log(`variant (immediate): ${v1.status} m3u8=${v1.text.trim().startsWith('#EXTM3U')} @${((Date.now()-t0)/1000).toFixed(1)}s ${v1.status!==200?v1.text.slice(0,30):''}`);
  const segLine = v1.text.split('\n').map(l=>l.trim()).filter(l=>l && !l.startsWith('#'))[0];
  if (segLine && v1.status === 200) {
    t0 = Date.now();
    const s1 = await gsGet(segLine, reqH);
    console.log(`segment (immediate): ${s1.status} bytes=${s1.text.length} @${((Date.now()-t0)/1000).toFixed(1)}s`);
  }
}
