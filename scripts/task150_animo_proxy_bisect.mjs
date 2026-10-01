#!/usr/bin/env node
// Task 150 — prod-side /proxy bisect for Animo masters. For each cycle:
// mint fresh via debug, then hit /proxy twice (no-hls streaming branch, and
// hls=1 buffered branch) within the token's 30s window. Measures which
// branch tarpits.
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const dbg = await (await fetch(`${PROD}/debug/source/animo?type=series&id=${encodeURIComponent('tt22248376:1:1')}&full=1`, { signal: AbortSignal.timeout(120000) })).json();
const raws = dbg.results || [];
if (!raws.length) { console.log('no cards', JSON.stringify(dbg).slice(0, 200)); process.exit(1); }
const master = raws.find((c) => /\.m3u8|\/p\?t=/.test(c.url || ''))?.url || raws[0].url;
const referer = raws[0].requestHeaders?.Referer || '';
console.log('minted master:', master.slice(0, 60) + '…');

async function timedGet(url, ms) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    const text = await res.text();
    return `status=${res.status} ${text.slice(0, 40).replace(/\n/g, '\\n')} @${((Date.now() - t0) / 1000).toFixed(1)}s`;
  } catch (e) {
    return `TIMEOUT/${e.name} @${((Date.now() - t0) / 1000).toFixed(1)}s`;
  }
}

const q = (extra) => `${PROD}/proxy?url=${encodeURIComponent(master)}&referer=${encodeURIComponent(referer)}${extra}`;
console.log('P1 /proxy NO hls (streaming branch):', await timedGet(q(''), 25000));
console.log('P2 /proxy hls=1 (forceHls branch):  ', await timedGet(q('&hls=1'), 25000));
