#!/usr/bin/env node
// Task 657 prod-verify — the owner's "more than 5 refreshes shows instantly
// only 2 streams" scenario, walked as a real user on the deployed build.
// 6 rounds per title on the /stremio/<uuid>/stream/... user path; per-round
// wall + count; final SWR counters. Real-user law: no debug shortcuts.
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const ROUNDS = 6;
const TITLES = [
  { key: 'GOT', label: 'GoT S1E1', type: 'series', id: 'tt0944947%3A1%3A1' },
  { key: 'FRIEREN', label: 'Frieren S1E1', type: 'series', id: 'tmdb%3A209867%3A1%3A1' },
  { key: 'COTW', label: 'Call of the Wild', type: 'movie', id: 'tt7504726' },
];

async function round(type, id) {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/stremio/${UUID}/stream/${type}/${id}.json`, { signal: AbortSignal.timeout(60000) });
  const wall = Date.now() - t0;
  let count = -1;
  try { count = (JSON.parse(await r.text()).streams || []).length; } catch {}
  return { status: r.status, wall, count };
}

async function swr() {
  try {
    const d = JSON.parse(await (await fetch(`${BASE}/debug/streamcache`, { signal: AbortSignal.timeout(20000) })).text());
    const s = d.swr || {};
    const pick = {};
    ['entries', 'stores', 'hits', 'misses', 'refreshes', 'mergedStores', 'urlFreshDrops', 'staleAllDropped', 'capTrims', 'skippedPartial', 'skippedEmpty'].forEach(k => { if (s[k] !== undefined) pick[k] = s[k]; });
    return pick;
  } catch (e) { return { err: String(e).slice(0, 80) }; }
}

async function main() {
  for (const t of TITLES) {
    const line = [];
    for (let r = 1; r <= ROUNDS; r++) {
      let res;
      try { res = await round(t.type, t.id); } catch (e) { res = { status: 0, wall: -1, count: -1, err: String(e).slice(0, 60) }; }
      line.push(`R${r}:${res.count}c@${(res.wall / 1000).toFixed(1)}s`);
      console.log(`[${t.key}] R${r} status=${res.status} wall=${res.wall}ms count=${res.count}`);
    }
    console.log(`[${t.key}] WALK: ${line.join(' → ')}`);
  }
  console.log('swr:', JSON.stringify(await swr()));
}

main().catch(e => { console.error('verify-failed', e); process.exit(1); });
