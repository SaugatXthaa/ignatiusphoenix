#!/usr/bin/env node
// Task 641 evidence: is the g0ldmine workers.dev 403 an IP-bound token, a
// flap, or persistent? Compare: direct-from-sandbox x3, via addon /proxy
// (Render egress) x2, and the healthy dolic45578 control x1.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const G0LD = 'https://files.g0ldmine.workers.dev/69ce453e556c8504cfe6340022a230e207271b5e8054ec9d3b4a3955b836d0cebe6c9836a78';
const DOLIC = 'https://files.dolic45578.workers.dev/dc8073357a0154b2327936cd358c5f4b55d11e1ac7ef4867db1c4341ab46d6a93089ad10a';

async function probe(url, tag, headers = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023', ...headers }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    let magic = '';
    try { const rd = r.body.getReader(); const { value } = await rd.read(); if (value) magic = Buffer.from(value.slice(0, 12)).toString('latin1'); await rd.cancel(); } catch { }
    console.log(`${tag}: ${r.status} ${Date.now() - t0}ms ct=${r.headers.get('content-type') || '-'} magic=${JSON.stringify(magic.slice(0, 12))} final=${(r.url || '').slice(0, 60)}`);
  } catch (e) {
    console.log(`${tag}: THREW ${Date.now() - t0}ms ${String(e?.message || e).slice(0, 60)}`);
  }
}

await probe(G0LD, 'g0ld direct #1');
await new Promise(r => setTimeout(r, 3000));
await probe(G0LD, 'g0ld direct #2');
await new Promise(r => setTimeout(r, 3000));
await probe(G0LD, 'g0ld direct #3');
await probe(G0LD + '', 'g0ld direct #4 (no extra pause)');
await probe(DOLIC, 'dolic control');
await new Promise(r => setTimeout(r, 2000));
// via the addon's own proxy = Render egress fetches the bytes
await probe(`${BASE}/proxy?url=${encodeURIComponent(G0LD)}`, 'g0ld via addon /proxy (Render egress) #1');
await new Promise(r => setTimeout(r, 2000));
await probe(`${BASE}/proxy?url=${encodeURIComponent(G0LD)}`, 'g0ld via addon /proxy (Render egress) #2');
