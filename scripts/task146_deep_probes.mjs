#!/usr/bin/env node
// Task 146: deep probes — castle m3u8 duration, atlantic proxy poison, pixeldrain playability
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── 1) Castle: fetch master m3u8 + variant, compute total duration
async function hlsDuration(url, headers = {}) {
  const r = await fetch(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  if (!body.includes('#EXTM3U')) return { ok: false, status: r.status, body: body.slice(0, 200) };
  if (body.includes('#EXT-X-STREAM-INF')) {
    // master → pick first variant
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('#EXT-X-STREAM-INF')) {
        let next = lines[i + 1]?.trim();
        if (next && !next.startsWith('#')) {
          const abs = new URL(next, url).href;
          const sub = await hlsDuration(abs, headers);
          return { ok: true, master: true, status: r.status, ...sub };
        }
      }
    }
    return { ok: true, status: r.status, variants: 0 };
  }
  // media playlist → sum EXTINF
  let total = 0, segs = 0;
  for (const m of body.matchAll(/#EXTINF:([\d.]+)/g)) { total += parseFloat(m[1]); segs++; }
  return { ok: true, status: r.status, totalSec: Math.round(total), segs, firstLines: body.split('\n').slice(0, 6).join(' | ') };
}

// ── 2) Atlantic via prod proxy
async function atlanticProbe() {
  const proxyUrl = 'https://ignatiusphoenix-r82q.onrender.com/proxy?url=' + encodeURIComponent('https://totallyacdn.org/cdn-m3u8?payload=YXf4HPrM3385mNaM.ATJxD69sdqlHlZXIzcrErURsJfZq');
  try {
    const r = await fetch(proxyUrl, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(25000) });
    const body = await r.text();
    console.log('ATLANTIC via /proxy: HTTP', r.status, 'content-type:', r.headers.get('content-type'));
    console.log('  body head:', body.slice(0, 220).replace(/\n/g, ' § '));
    if (body.includes('#EXTM3U')) {
      const d = await hlsDuration(proxyUrl);
      console.log('  → duration probe:', JSON.stringify(d).slice(0, 300));
    }
  } catch (e) { console.log('ATLANTIC via /proxy FAIL:', e.message); }
  // device-direct (from this egress)
  try {
    const r2 = await fetch('https://totallyacdn.org/cdn-m3u8?payload=YXf4HPrM3385mNaM.ATJxD69sdqlHlZXIzcrErURsJfZq', {
      headers: { 'user-agent': UA, referer: 'https://atlantic.st/', origin: 'https://atlantic.st' }, signal: AbortSignal.timeout(20000),
    });
    const b2 = await r2.text();
    console.log('ATLANTIC device-direct (sandbox egress): HTTP', r2.status, 'CT:', r2.headers.get('content-type'));
    console.log('  body head:', b2.slice(0, 220).replace(/\n/g, ' § '));
  } catch (e) { console.log('ATLANTIC device-direct FAIL:', e.message); }
}

// ── 3) pixeldrain.dev vs pixeldrain.com
async function pixeldrainProbe() {
  for (const u of ['https://pixeldrain.dev/api/file/GTHf7ubf', 'https://pixeldrain.com/api/file/GTHf7ubf', 'https://pixeldrain.com/api/file/GTHf7ubf?download']) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
      const ct = r.headers.get('content-type');
      console.log('PIXELDRAIN', u, '→ HTTP', r.status, 'CT:', ct, 'CL:', r.headers.get('content-length'));
      if (r.ok && ct && !/video|octet/.test(ct)) {
        const t = await r.text();
        console.log('   body head:', t.slice(0, 160).replace(/\n/g, ' '));
      }
    } catch (e) { console.log('PIXELDRAIN', u, 'FAIL:', e.message.slice(0, 80)); }
  }
}

// ── run
const castleUrl = 'https://img1.hscow.com/hls_mps/1de93a7b7e2c674e6314bfd3a81b0d26dd43b46d/720/index_287.m3u8?Expires=1790763619&KeyName=Signature&Signature=VjBhSG7uX0Sx';
console.log('── CASTLE hscow m3u8 ──');
try { console.log(JSON.stringify(await hlsDuration(castleUrl)).slice(0, 400)); } catch (e) { console.log('FAIL', e.message); }

console.log('\n── ATLANTIC ──');
await atlanticProbe();

console.log('\n── PIXELDRAIN ──');
await pixeldrainProbe();
