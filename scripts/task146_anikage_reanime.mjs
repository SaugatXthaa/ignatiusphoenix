#!/usr/bin/env node
// Dissect AniKage variant-400 and ReAnime seg-403 from the saved series round
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const j = JSON.parse(fs.readFileSync('/tmp/t146_ds_series.json', 'utf8'));

// ── AniKage
const ak = (j.streams || []).find(s => /AniKage/.test(s.name || ''));
if (ak) {
  console.log('── AniKage card ──');
  console.log('proxy url:', ak.url.slice(0, 120));
  const r = await fetch(ak.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  console.log('master HTTP', r.status, 'head:\n' + body.split('\n').slice(0, 8).join('\n'));
  const vLine = body.split('\n').find(l => l.trim() && !l.startsWith('#'));
  if (vLine) {
    const vAbs = new URL(vLine.trim(), ak.url).href;
    console.log('\nvariant url:', vAbs.slice(0, 160));
    const r2 = await fetch(vAbs, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
    const b2 = await r2.text();
    console.log('variant HTTP', r2.status, 'ct:', r2.headers.get('content-type'), 'body head:', b2.slice(0, 200).replace(/\n/g, ' § '));
  }
}

// ── ReAnime
const ra = (j.streams || []).find(s => /ReAnime/.test(s.name || ''));
if (ra) {
  console.log('\n── ReAnime card ──');
  console.log('proxy url:', ra.url.slice(0, 140));
  const r = await fetch(ra.url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  console.log('playlist HTTP', r.status, 'first lines:\n' + body.split('\n').slice(0, 10).join('\n'));
  const segLine = body.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
  if (segLine) {
    const segAbs = new URL(segLine, ra.url).href;
    console.log('\nseg url:', segAbs.slice(0, 160));
    const sr = await fetch(segAbs, { headers: { 'user-agent': UA, range: 'bytes=0-1023' }, signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await sr.arrayBuffer());
    console.log('seg HTTP', sr.status, 'ct:', sr.headers.get('content-type'), 'len', buf.length, 'head:', buf.slice(0, 60).toString('latin1').replace(/[^\x20-\x7e]/g, '.').slice(0, 60));
  }
}
