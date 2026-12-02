#!/usr/bin/env node
// Task 656 PROD VERIFY — the owner's standing demand: verify end-to-end as a
// real user on the deployed build (1.9.475), including THE class this fix
// targets: user rounds DURING a live sweep must now carry near-idle yields.
// Sparse polling throughout (Cloudflare-rate-limit-safe: one /health per
// round, no tight watcher).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOST = 'ignatiusphoenix-7u20.onrender.com';
const TITLES = [
  { key: 'OWNER', label: 'Toy Story 5 (owner report)', type: 'movie', id: 'tt29355505', rounds: 2 },
  { key: 'COTW', label: 'Call of the Wild', type: 'movie', id: 'tt7504726', rounds: 2 },
  { key: 'GOT', label: 'GoT S1E1', type: 'series', id: 'tt0944947:1:1', rounds: 2 },
  { key: 'INCEPTION', label: 'Inception', type: 'movie', id: 'tt1375666', rounds: 2 },
  { key: 'STEPS', label: 'STEPS', type: 'movie', id: 'tt14413964', rounds: 2 },
];
const SWEEP_COLD = { key: 'SE7EN', label: 'Se7en (cold, during forced sweep)', type: 'movie', id: 'tt0114369', rounds: 3 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const stallsSeen = new Set();
let maxLast = 0;

async function healthOnce(tag) {
  try {
    const h = await (await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).json();
    const last = h.loopLag?.lastMs ?? 0;
    if (last > maxLast) maxLast = last;
    const sw = h.sweep || {};
    for (const st of h.loopStallRecent || []) {
      if (!stallsSeen.has(st.at)) {
        stallsSeen.add(st.at);
        console.log(`    [${tag}] stall-ring: at=${st.at} lagMs=${st.lagMs} sweepRunning=${sw.sweepRunning}`);
      }
    }
    return h;
  } catch { return null; }
}

async function round(type, id, tag) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/stremio/${UUID}/stream/${type}/${encodeURIComponent(id)}.json`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(100000) });
    const j = await r.json();
    const streams = j.streams || [];
    const bySrc = {};
    for (const s of streams) { const k = s._src || '?'; bySrc[k] = (bySrc[k] || 0) + 1; }
    await healthOnce(tag);
    return { status: r.status, wall: Date.now() - t0, count: streams.length, fams: Object.keys(bySrc).length, bySrc, cc: r.headers.get('cache-control') };
  } catch (e) {
    return { status: 0, wall: Date.now() - t0, count: 0, fams: 0, bySrc: {}, err: String(e?.message || e).slice(0, 80) };
  }
}

async function sc(tag) {
  try {
    const j = await (await fetch(`${BASE}/debug/streamcache`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) })).json();
    const s = j.swr || {}, m = j.mem || {};
    console.log(`[${tag}] swr[h=${s.hits} m=${s.misses} st=${s.stores} mSt=${s.mergedStores} rf=${s.refreshes} rfFail=${s.refreshFails} ufd=${s.urlFreshDrops} staleMost=${s.staleMostDropped ?? '-'}] mem[h=${m.hits} m=${m.misses} keys=${m.keys} entries=${m.entries}] eager[${JSON.stringify(j.eager)}]`);
    return j;
  } catch { return null; }
}

(async () => {
  console.log(`=== TASK 656 PROD VERIFY — build 1.9.475, user path, sparse polling ===`);
  const h0 = await healthOnce('boot');
  console.log(`version=${h0?.version} bootAt=${h0?.bootAt} sweepRunning=${h0?.sweep?.sweepRunning} sweepCount=${h0?.sweep?.sweepCount} rss=${h0?.memoryMB?.rss}MB`);
  if (h0?.version !== '1.9.475') { console.log('VERSION MISMATCH — aborting'); process.exit(1); }
  const sc0 = await sc('pre');

  console.log(`\n--- Phase 1: idle matrix (5 titles × 2 rounds, owner title first) ---`);
  const results = {};
  for (const t of TITLES) {
    results[t.key] = [];
    for (let r = 1; r <= t.rounds; r++) {
      const res = await round(t.type, t.id, `${t.key}-R${r}`);
      results[t.key].push(res);
      const flag = res.wall > 47000 ? ' <<WALL' : '';
      console.log(`${t.key}-R${r}: status=${res.status} wall=${res.wall}ms count=${res.count} families=${res.fams} cc=${res.cc || '-'} ${res.err || ''}${flag}`);
      if (res.count) console.log(`    census: ${Object.entries(res.bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ').slice(0, 220)}`);
      await sleep(3000);
    }
  }

  console.log(`\n--- Phase 2: THE SWEEP-DURING-TRAFFIC PROOF (force sweep, resolve a cold title under it) ---`);
  let forceRes = 'n/a';
  try {
    const r = await fetch(`${BASE}/api/status/refresh`, {
      method: 'POST',
      headers: { 'User-Agent': UA, Origin: `https://${HOST}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30000),
    });
    forceRes = `${r.status} ${(await r.json().catch(() => ({}))).started ?? ''}`;
  } catch (e) { forceRes = 'ERR ' + e.message; }
  console.log(`force: ${forceRes}`);
  await sleep(5000);
  const hMid = await healthOnce('mid');
  console.log(`sweep during proof: running=${hMid?.sweep?.sweepRunning} count=${hMid?.sweep?.sweepCount} activeProbes=${hMid?.sweep?.activeProbes}`);
  const sweepRes = [];
  for (let r = 1; r <= SWEEP_COLD.rounds; r++) {
    const h = await healthOnce(`SE7EN-R${r}`);
    const live = !!h?.sweep?.sweepRunning;
    const res = await round(SWEEP_COLD.type, SWEEP_COLD.id, `SE7EN-R${r}`);
    sweepRes.push(res);
    console.log(`SE7EN-R${r} [sweep:${live ? 'LIVE' : 'idle'}]: status=${res.status} wall=${res.wall}ms count=${res.count} families=${res.fams} cc=${res.cc || '-'} ${res.err || ''}`);
    if (res.count) console.log(`    census: ${Object.entries(res.bySrc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', ').slice(0, 220)}`);
    await sleep(3000);
  }

  console.log(`\n--- Phase 3: post-sweep tail (same cold title, sweep ended or winding down) ---`);
  await sleep(30000);
  const hTail = await healthOnce('tail');
  console.log(`sweep now: running=${hTail?.sweep?.sweepRunning}`);
  const tailRes = await round(SWEEP_COLD.type, SWEEP_COLD.id, 'tail');
  console.log(`SE7EN-tail [sweep:${hTail?.sweep?.sweepRunning ? 'LIVE' : 'idle'}]: status=${tailRes.status} wall=${tailRes.wall}ms count=${tailRes.count} families=${tailRes.fams}`);

  const sc1 = await sc('post');
  console.log(`\n=== SUMMARY ===`);
  for (const [k, arr] of Object.entries(results)) console.log(`${k}: ${arr.map((x) => `R${results[k].indexOf(x) + 1}:${x.count}c/${x.fams}f/${Math.round(x.wall / 1000)}s`).join('  ')}`);
  console.log(`SWEEP-PROOF Se7en: ${sweepRes.map((x, i) => `R${i + 1}:${x.count}c/${x.fams}f/${Math.round(x.wall / 1000)}s`).join('  ')} + tail:${tailRes.count}c/${tailRes.fams}f`);
  console.log(`maxLast=${maxLast}ms stallRingUnique=${stallsSeen.size}`);
  process.exit(0);
})();
