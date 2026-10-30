// Task 312 — resolve the kyoto master payload end-to-end (the Task-110 gate:
// card URL → playlist levels → segment magic bytes) + subtitle payload check.
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const OUT = '/tmp/task312_payload_resolve.json';
const R = [];

async function step(name, url, opts = {}) {
  const e = { name, url: url.slice(0, 220) };
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      redirect: opts.follow === false ? 'manual' : 'follow',
      headers: { 'User-Agent': UA, ...(opts.headers || {}) },
      signal: AbortSignal.timeout(15000),
    });
    e.status = r.status;
    e.finalUrl = r.url.slice(0, 220);
    e.ct = r.headers.get('content-type') || '';
    const t = await r.text();
    e.bytes = t.length;
    e.head = t.slice(0, 400).replace(/\s+/g, ' ');
    e.isM3u8 = t.includes('#EXTM3U');
    e.isDecoy = /youtube|google\.com\/sorry|hm-decoy|atlantic\.st/i.test(t.slice(0, 2000)) || /hm-decoy|atlantic\.st/i.test(r.url);
  } catch (err) {
    e.err = String(err?.message || err).slice(0, 120);
  }
  e.ms = Date.now() - t0;
  R.push(e);
  console.log(`${name}: ${e.status || e.err} ct=${e.ct || '-'} m3u8=${!!e.isM3u8} decoy=${!!e.isDecoy} (${e.ms}ms)`);
  return e;
}

// 1. fresh mint (payloads expire; mint anew)
const mint = await fetch('https://stream.hls.lol/kyoto?anilistId=154587&episode=1', {
  headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
const mintJson = await mint.json();
fs.writeFileSync('/tmp/task312_fresh_mint.json', JSON.stringify(mintJson, null, 1));
console.log('mint title:', mintJson.title, 'kind:', mintJson.kind, 'subs:', (mintJson.subtitles || []).length);

// 2. master payload — manual first (see redirect class)
const m1 = await step('master manual', mintJson.url, { follow: false });
// 3. master payload — follow all the way
const m2 = await step('master follow', mintJson.url);

// 4. subtitle payload #1 (Arabic per earlier label)
const subUrl = (mintJson.subtitles || [])[0]?.url;
if (subUrl) await step('subtitle follow', subUrl);

// 5. if master followed to an m3u8, walk variant + segment
if (m2.isM3u8) {
  const lines = m2.head ? '' : '';
  const full = await (await fetch(m2.finalUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) })).text();
  fs.writeFileSync('/tmp/task312_master.m3u8', full);
  const variant = full.split('\n').find((l) => l && !l.startsWith('#'));
  console.log('first variant line:', (variant || '').slice(0, 160));
  if (variant) {
    const vUrl = new URL(variant.trim(), m2.finalUrl).toString();
    const v = await step('variant fetch', vUrl);
    if (v.isM3u8) {
      const vfull = await (await fetch(v.finalUrl || vUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) })).text();
      fs.writeFileSync('/tmp/task312_variant.m3u8', vfull);
      const seg = vfull.split('\n').filter((l) => l && !l.startsWith('#')).pop();
      console.log('first segment:', (seg || '').slice(0, 160));
      if (seg) {
        const sUrl = new URL(seg.trim(), v.finalUrl || vUrl).toString();
        // Range probe — magic bytes
        const r = await fetch(sUrl, { headers: { 'User-Agent': UA, Range: 'bytes=0-63' }, signal: AbortSignal.timeout(15000) });
        const buf = Buffer.from(await r.arrayBuffer());
        const hex = buf.subarray(0, 16).toString('hex');
        const magic = buf.subarray(4, 8).toString('ascii') === 'ftyp' ? 'fMP4(ftyp)'
          : buf[0] === 0x47 ? 'MPEGTS'
          : /#EXTM3U/.test(buf.toString('utf8')) ? 'M3U8'
          : 'unknown';
        R.push({ name: 'segment magic', url: sUrl.slice(0, 220), status: r.status, ct: r.headers.get('content-type'), hex, magic, cr: r.headers.get('content-range') });
        console.log('segment:', r.status, magic, hex);
      }
    }
  }
}

fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
console.log('saved', OUT);
