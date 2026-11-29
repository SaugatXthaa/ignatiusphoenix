#!/usr/bin/env node
// Task 641: token-decay curve for a freshly minted HubCloud "Download File"
// workers.dev final. Fresh /dl mint → probe the 302 target via (a) direct
// from sandbox, (b) addon /proxy (Render egress) at +0/+30/+60/+120s.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const t0 = Date.now();
const st = await (await fetch(`${BASE}/stremio/${UUID}/stream/movie/tt7504726.json`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(100000) })).json();
const dlCard = (st.streams || []).find((s) => /\/dl\//.test(s.url || '') && /4K UHD/.test(s.name || s.title || ''));
console.log(`mint: /dl card found=${!!dlCard} (${Date.now() - t0}ms)`);
const el = (ms) => `T+${Math.round((Date.now() - t0 - ms) / 1000)}s`;

const r = await fetch(dlCard.url, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(60000) });
const target = r.headers.get('location') || '';
console.log(`${el(0)}: /dl -> ${r.status} loc=${target.slice(0, 80)}`);
if (!target.startsWith('http')) { console.log('no direct target; aborting'); process.exit(0); }

async function probe(url, tag) {
  try {
    const rr = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
    let magic = '';
    try { const rd = rr.body.getReader(); const { value } = await rd.read(); if (value) magic = Buffer.from(value.slice(0, 12)).toString('latin1'); await rd.cancel(); } catch { }
    console.log(`  ${tag}: ${rr.status} ct=${(rr.headers.get('content-type') || '-').slice(0, 24)} magic=${JSON.stringify(magic.slice(0, 12))}`);
  } catch (e) { console.log(`  ${tag}: THREW ${String(e?.message || e).slice(0, 50)}`); }
}

const points = [0, 30000, 60000, 120000];
let last = 0;
for (const at of points) {
  const wait = at - (Date.now() - t0);
  if (wait > 0) await new Promise((r2) => setTimeout(r2, wait));
  console.log(el(0) + ':');
  await probe(target, 'direct-sandbox');
  await probe(`${BASE}/proxy?url=${encodeURIComponent(target)}`, 'via-addon-proxy(Render)');
}
console.log('DONE decay curve');
