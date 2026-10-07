#!/usr/bin/env node
// Task 184: pixeldrain availability-flip churn watcher.
// Polls a fixed set of pixeldrain file ids across two oracles —
//   (1) HEAD status (the card-ship liveness signal), and
//   (2) /api/file/<id>/info availability field (Task 183 captcha/abuse oracle)
// — from the PROD egress (rawfetch) and records verdict flips over time.
// Usage:
//   node task184_pd_churn_watch.mjs                 → one cycle, prints verdicts
//   node task184_pd_churn_watch.mjs --watch N       → N cycles, 3min gaps
import fs from 'fs';

const BASE = 'https://ignatiusphoenix-5zrn.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task184_pd_churn.json';
// Live ids harvested from prod cards 2026-10-05 (movieshuntv2 Frieren-era files)
// + one known DMCA decoy (negn6f) as a negative control.
const IDS = JSON.parse(process.env.PD_IDS || JSON.stringify(['AfTp464t', 'vnvpqDkS', 'yZPAF4To', 'negn6f']));

async function rawfetch(url) {
  const u = `${BASE}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=3000`;
  const r = await fetch(u, { signal: AbortSignal.timeout(40000) });
  return r.json();
}

async function verdict(id) {
  const v = { id, at: new Date().toISOString() };
  // HEAD oracle (PROD egress — the card-ship liveness signal)
  try {
    const h = await rawfetch(`https://pixeldrain.dev/api/file/${id}`);
    v.head = h.ok ? h.status : (h.status || `err:${(h.cause || '').slice(0, 40)}`);
  } catch (e) { v.head = 'err:' + e.message.slice(0, 30); }
  // /info availability oracle — file STATE, IP-independent → direct fetch.
  // rawfetch caps head at 300 chars and availability sits deeper in the JSON.
  try {
    const r = await fetch(`https://pixeldrain.com/api/file/${id}/info`, { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      const j = await r.json();
      v.availability = String(j.availability ?? '');
      v.name = (j.name || '').slice(0, 50);
      v.size = j.size || null;
    } else {
      v.availability = `http${r.status}`;
    }
  } catch (e) {
    // .com blocked from some egresses → fall back to .dev mirror
    try {
      const r2 = await fetch(`https://pixeldrain.dev/api/file/${id}/info`, { signal: AbortSignal.timeout(15000) });
      const j = await r2.json();
      v.availability = String(j.availability ?? '');
      v.name = (j.name || '').slice(0, 50);
      v.size = j.size || null;
    } catch (e2) { v.availability = 'err:' + e2.message.slice(0, 30); }
  }
  return v;
}

async function cycle() {
  const out = [];
  for (const id of IDS) {
    out.push(await verdict(id));
    await new Promise(r => setTimeout(r, 1500));
  }
  return out;
}

const label = (v) => `${v.id}: head=${v.head} avail="${v.availability}" ${v.name ? `(${v.name})` : ''}`;

const one = await cycle();
for (const v of one) console.log(label(v));

if (process.argv.includes('--watch')) {
  const n = parseInt(process.argv[process.argv.indexOf('--watch') + 1], 10) || 6;
  let history = [];
  try { history = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch {}
  if (!Array.isArray(history)) history = [];
  history.push({ at: new Date().toISOString(), verdicts: one });
  for (let i = 1; i < n; i++) {
    await new Promise(r => setTimeout(r, 180000));
    const c = await cycle();
    history.push({ at: new Date().toISOString(), verdicts: c });
    for (const v of c) console.log(label(v));
    // bounded history
    if (history.length > 200) history = history.slice(-200);
    fs.writeFileSync(OUT, JSON.stringify(history, null, 2));
  }
  fs.writeFileSync(OUT, JSON.stringify(history, null, 2));
  console.log(`saved ${history.length} cycles → task184_pd_churn.json`);
}
