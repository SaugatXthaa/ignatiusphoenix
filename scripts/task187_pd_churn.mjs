#!/usr/bin/env node
/**
 * Task 187: pixeldrain availability-flip churn check (Task 184 follow-up).
 * Harvests LIVE pixeldrain ids from prod merged streams + the new vegamovies2
 * files, then polls three oracles per id per cycle:
 *   (1) HEAD  — prod-egress rawfetch (card-ship liveness signal)
 *   (2) RANGE — prod-egress rawfetch GET bytes=0-1 (real player signal)
 *   (3) INFO  — /api/file/<id>/info availability (file STATE, IP-independent)
 * Short 60s cycles x8 to catch flips. Saves bounded history.
 */
import fs from 'fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task187_pd_churn.json';
const CYCLES = 3;
const GAP_MS = 30000;

// 1. harvest live ids from prod (fresh cards beat stale lists)
async function harvestIds() {
  const ids = new Set();
  try {
    const r = await (await fetch(BASE + '/stream/movie/tt1375666.json', { signal: AbortSignal.timeout(75000) })).json();
    for (const s of r.streams || []) {
      const m = String(s.url || '').match(/pixeldrain\.(?:com|dev)\/api\/file\/([A-Za-z0-9]+)/i);
      if (m) ids.add(m[1]);
    }
  } catch { /* merged may be cold */ }
  // vegamovies2 revival files (Task 187) + known decoy negative control
  ['t2XRFDfJ', 'DKavuvFm', 'PB7Ed1qA', 'negn6f'].forEach((x) => ids.add(x));
  return [...ids].slice(0, 12);
}

async function rawfetch(url) {
  const r = await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(url)}&maxbytes=3000`, { signal: AbortSignal.timeout(40000) });
  return r.json();
}

async function verdict(id) {
  const v = { id, at: new Date().toISOString() };
  try {
    const h = await rawfetch(`https://pixeldrain.dev/api/file/${id}`);
    v.head = h.ok ? h.status : (h.status || `err:${(h.cause || '').slice(0, 30)}`);
  } catch (e) { v.head = 'err:' + e.message.slice(0, 24); }
  // RANGE oracle via a real ranged GET through the prod range-proxy (player class)
  try {
    const proxy = `${BASE}/range-proxy?url=${encodeURIComponent('https://pixeldrain.com/api/file/' + id)}`;
    const rp = await fetch(proxy, { headers: { Range: 'bytes=0-1' }, signal: AbortSignal.timeout(40000) });
    await rp.body?.cancel?.();
    v.range = rp.status;
  } catch (e) { v.range = 'err:' + e.message.slice(0, 24); }
  // INFO oracle (file state, IP-independent)
  try {
    const r = await fetch(`https://pixeldrain.com/api/file/${id}/info`, { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      const j = await r.json();
      v.availability = String(j.availability ?? '');
      v.name = (j.name || '').slice(0, 40);
    } else v.availability = `http${r.status}`;
  } catch (e) { v.availability = 'err:' + e.message.slice(0, 24); }
  return v;
}

const ids = await harvestIds();
console.log('watching ids:', ids.join(', '));
let history = [];
try {
  const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  if (Array.isArray(prev)) history = prev;
} catch { /* fresh */ }
for (let c = 0; c < CYCLES; c++) {
  const verdicts = [];
  for (const id of ids) {
    verdicts.push(await verdict(id));
    await new Promise((r) => setTimeout(r, 1200));
  }
  history.push({ at: new Date().toISOString(), verdicts });
  fs.writeFileSync(OUT, JSON.stringify(history, null, 2)); // crash-safe: persist every cycle
  const line = verdicts.map((v) => `${v.id}:H${v.head}/R${v.range}/${String(v.availability).slice(0, 8)}`).join(' | ');
  console.log(`[cycle ${c + 1}/${CYCLES}] ${line}`);
  if (c < CYCLES - 1) await new Promise((r) => setTimeout(r, GAP_MS));
}

// analysis
console.log('\n===== FLIP ANALYSIS =====');
for (const id of ids) {
  const series = history.map((h) => h.verdicts.find((v) => v.id === id)).filter(Boolean);
  const heads = [...new Set(series.map((v) => String(v.head)))];
  const ranges = [...new Set(series.map((v) => String(v.range)))];
  const avails = [...new Set(series.map((v) => String(v.availability)))];
  const flipped = heads.length > 1 || ranges.length > 1 || avails.length > 1;
  console.log(`${id}: head=[${heads.join(',')}] range=[${ranges.join(',')}] avail=[${avails.join(',')}] ${flipped ? '⚠ FLIPS' : 'stable'}`);
}
fs.writeFileSync(OUT, JSON.stringify(history, null, 2));
console.log(`\nsaved ${history.length} cycles → ${OUT}`);
