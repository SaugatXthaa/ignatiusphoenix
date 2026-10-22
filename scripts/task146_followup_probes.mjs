#!/usr/bin/env node
// Task 146 follow-up: fresh castle card → immediate duration probe;
// atlantic fresh payload → full playlist duration + segment sniff; pixeldrain Range test.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';

async function hlsFull(url, headers = {}, depth = 0) {
  const r = await fetch(url, { headers: { 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  if (!body.includes('#EXTM3U')) return { status: r.status, notM3U8: body.slice(0, 160) };
  if (body.includes('#EXT-X-STREAM-INF') && depth < 2) {
    const lines = body.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('#EXT-X-STREAM-INF')) {
        const next = lines[i + 1]?.trim();
        if (next && !next.startsWith('#')) return hlsFull(new URL(next, url).href, headers, depth + 1);
      }
    }
  }
  let total = 0, segs = 0; const segUrls = [];
  for (const m of body.matchAll(/#EXTINF:([\d.]+)/g)) { total += parseFloat(m[1]); segs++; }
  for (const m of body.matchAll(/^(https?:\/\/\S+|\/\S+|\S+\.ts)$/gm)) { if (segUrls.length < 3) segUrls.push(m[1]); }
  return { status: r.status, totalSec: Math.round(total), segs, segUrls };
}

// 1) CASTLE fresh
console.log('── CASTLE fresh card ──');
try {
  const dbg = await (await fetch(`${BASE}/debug/source/castle?type=movie&id=tt32820897`, { signal: AbortSignal.timeout(60000) })).json();
  for (const c of (dbg.results || []).slice(0, 3)) {
    console.log('card:', (c.meta?.title || '').slice(0, 80));
    console.log('  url:', c.url?.slice(0, 120));
    try {
      const d = await hlsFull(c.url);
      console.log('  → probe:', JSON.stringify(d).slice(0, 420));
      if (d.segUrls?.[0]) {
        const segAbs = new URL(d.segUrls[0], c.url).href;
        const sr = await fetch(segAbs, { headers: { 'user-agent': UA, range: 'bytes=0-4095' }, signal: AbortSignal.timeout(20000) });
        const buf = Buffer.from(await sr.arrayBuffer());
        console.log('  seg:', sr.status, sr.headers.get('content-type'), 'ftyp:', buf.slice(4, 8).toString(), buf.slice(8, 12).toString(), 'len', buf.length);
      }
    } catch (e) { console.log('  probe FAIL:', e.message.slice(0, 90)); }
  }
} catch (e) { console.log('castle debug FAIL:', e.message); }

// 2) ATLANTIC fresh
console.log('\n── ATLANTIC fresh card ──');
try {
  const dbg = await (await fetch(`${BASE}/debug/source/atlantic?type=movie&id=tt32820897`, { signal: AbortSignal.timeout(60000) })).json();
  const c = (dbg.results || [])[0];
  console.log('logs:', (dbg.logs || []).slice(-3).join(' | '));
  if (c) {
    const inner = decodeURIComponent(c.url.split('url=')[1] || '');
    console.log('inner url:', inner.slice(0, 120));
    for (const label of ['device-direct', 'via-proxy']) {
      const u = label === 'via-proxy' ? c.url : inner;
      try {
        const d = await hlsFull(u, label === 'device-direct' ? { referer: 'https://atlantic.st/', origin: 'https://atlantic.st' } : {});
        console.log(`  ${label}:`, JSON.stringify(d).slice(0, 420));
        if (d.segUrls?.[0]) {
          const segAbs = new URL(d.segUrls[0], inner).href;
          const sr = await fetch(segAbs, { headers: { 'user-agent': UA, referer: 'https://atlantic.st/', range: 'bytes=0-2047' }, signal: AbortSignal.timeout(20000) });
          const buf = Buffer.from(await sr.arrayBuffer());
          console.log(`  ${label} seg:`, sr.status, sr.headers.get('content-type'), 'len', buf.length, 'head:', buf.slice(0, 24).toString('hex').slice(0, 30));
        }
      } catch (e) { console.log(`  ${label} FAIL:`, e.message.slice(0, 90)); }
    }
  }
} catch (e) { console.log('atlantic debug FAIL:', e.message); }

// 3) ATLANTIC on another title (is it globally broken or per-title?)
console.log('\n── ATLANTIC other titles ──');
for (const t of [['tt15239678', 'movie', 'Dune 2'], ['tt0903747', 'series', 'GoT S1E1']]) {
  try {
    const [id, type, label] = t;
    const url = type === 'movie' ? `${BASE}/debug/source/atlantic?type=movie&id=${id}` : `${BASE}/debug/source/atlantic?type=series&id=${id}&season=1&episode=1`;
    const dbg = await (await fetch(url, { signal: AbortSignal.timeout(60000) })).json();
    const c = (dbg.results || [])[0];
    console.log(`${label}: ${dbg.count} cards`, c ? c.url.slice(0, 100) : (dbg.logs || []).slice(-1).join(''));
    if (c) {
      const inner = decodeURIComponent(c.url.split('url=')[1] || '');
      const d = await hlsFull(inner, { referer: 'https://atlantic.st/', origin: 'https://atlantic.st' }).catch(e => ({ fail: e.message }));
      console.log('   probe:', JSON.stringify(d).slice(0, 260));
    }
  } catch (e) { console.log('FAIL', e.message.slice(0, 80)); }
}

// 4) PIXELDRAIN Range + seek
console.log('\n── PIXELDRAIN range ──');
try {
  const r = await fetch('https://pixeldrain.dev/api/file/GTHf7ubf', { headers: { 'user-agent': UA, range: 'bytes=0-1023' }, signal: AbortSignal.timeout(20000) });
  const buf = Buffer.from(await r.arrayBuffer());
  console.log('Range 0-1023 →', r.status, r.headers.get('content-range'), 'CT:', r.headers.get('content-type'), 'magic:', buf.slice(4, 8).toString());
  const r2 = await fetch('https://pixeldrain.dev/api/file/GTHf7ubf', { headers: { 'user-agent': UA, range: 'bytes=5372830000-' }, signal: AbortSignal.timeout(20000) });
  console.log('Range tail →', r2.status, r2.headers.get('content-range'));
} catch (e) { console.log('FAIL', e.message.slice(0, 80)); }
