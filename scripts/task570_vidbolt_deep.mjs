#!/usr/bin/env node
// Task 570 — vidbolt deep playability: variant + segment + subtitle hops BARE
// (the card will ship headerless; every hop must answer bare).
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = (url, hdrs = {}) => gotScraping({
  url, headers: { 'User-Agent': UA, ...hdrs },
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  throwHttpErrors: false, timeout: { request: 20000 },
});

// fresh resolve (spaced — vidbolt rate-limits rapid bursts with a temp 403)
let j = null;
for (let i = 0; i < 5 && !j; i++) {
  await new Promise((r) => setTimeout(r, 20000));
  const rr = await get('https://vidbolt.xyz/api/resolve?id=27205&type=movie');
  try { j = JSON.parse(String(rr.body || '')); } catch { console.log(`attempt ${i}: HTTP ${rr.statusCode} html — cooldown`); }
}
const r = { body: JSON.stringify(j) };
const src = j.stream?.sources?.[0];
if (!src) { console.log('no source'); process.exit(1); }
console.log('quality:', src.quality, 'kind:', src.kind);
console.log('url host:', new URL(src.url).host);

// master from the response payload
const master = String(src.master || '');
const subRows = [...master.matchAll(/#EXT-X-MEDIA:TYPE=SUBTITLES,[^\n]*URI="([^"]+)"/g)].map((m) => m[1]);
const varRows = master.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.trim()).filter(Boolean);
console.log('master: variant rows:', varRows.length, ' sub URIs:', subRows);

// 1. variant playlist BARE
for (const v of varRows.slice(0, 2)) {
  const vUrl = new URL(v, src.url).href;
  const vr = await get(vUrl);
  const vb = String(vr.rawBody || '');
  const seg = vb.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  console.log(`variant ${vUrl.slice(0, 70)}: ${vr.statusCode} ${vb.length}B segs=${(vb.match(/#EXTINF/g) || []).length}`);
  if (seg) {
    const sUrl = new URL(seg, vUrl).href;
    const sr = await get(sUrl, { Range: 'bytes=0-8191' });
    const buf = sr.rawBody || Buffer.alloc(0);
    console.log(`  segment: ${sr.statusCode} ${buf.length}B ts=${buf[0] === 0x47} fmp4=${buf.slice(4, 8).toString() === 'ftyp'} ct=${String(sr.headers['content-type'] || '').slice(0, 30)}`);
  }
}

// 2. subtitle media playlist BARE
if (subRows[0]) {
  const sUrl = new URL(subRows[0], src.url).href;
  const sr = await get(sUrl);
  const sb = String(sr.rawBody || '');
  const subSeg = sb.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'));
  console.log(`subtitle playlist: ${sr.statusCode} ${sb.length}B starts=${sb.slice(0, 7)}`);
  if (subSeg) {
    const ssUrl = new URL(subSeg, sUrl).href;
    const ssr = await get(ssUrl, { Range: 'bytes=0-1023' });
    const sbuf = ssr.rawBody || Buffer.alloc(0);
    console.log(`  subtitle file: ${ssr.statusCode} ${sbuf.length}B vtt=${String(sbuf.slice(0, 200)).includes('WEBVTT')}`);
  }
}
