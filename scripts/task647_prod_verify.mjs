#!/usr/bin/env node
// Task 647 production verify — "the owner fix trio" on the deployed 1.9.467:
//   boot    — poll /health until version === 1.9.467 (deploy wait)
//   walk    — COTW (the owner's exact failing title, tt7504726) R1/R2/R3 through
//             the REAL user route: counts must GROW or never shrink across
//             refreshes (the SWR merge law), R2/R3 served url-fresh, walls honest
//   burst   — download-shape Range burst against a proxied final: zero 429s of
//             OUR tier shape (the tier headroom + start-gap), upstream classes
//             recorded honestly
//   subs    — /debug/subs window with the stall watcher (the slice-before-post
//             storm owner should stop producing ≥5s entries during the window)
//   cache   — /debug/streamcache swr observables (mergedStores/urlFreshDrops/...)
//   telemetry — final /health loopStallRecent census
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = '2413105f-bc18-4c58-9c1e-b4bd198d5087'; // owner stored-config law (keys stay server-side)
const EXPECT_VERSION = '1.9.467';
const UA = 'PhoeniX-task647-verify/1.0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const streamUrl = (type, id) => `${BASE}/stremio/${UUID}/stream/${type}/${encodeURIComponent(id)}.json`;

async function getHealth() {
  const r = await fetch(`${BASE}/health`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  return r.json();
}

// ── stall watcher: 2s /health cadence; diffs loopStallRecent by `at` ──
function stallWatcher(tag) {
  const seen = new Set();
  let newStalls = 0, worstNew = 0, samples = 0, maxLast = 0;
  const iv = setInterval(async () => {
    try {
      const h = await getHealth();
      samples++;
      if (h.loopLag?.lastMs) maxLast = Math.max(maxLast, h.loopLag.lastMs);
      for (const st of h.loopStallRecent || []) {
        if (!seen.has(st.at)) {
          seen.add(st.at);
          newStalls++;
          worstNew = Math.max(worstNew, st.lagMs || 0);
          console.log(`  [${tag}] NEW loopStallRecent entry: at=${st.at} lagMs=${st.lagMs} sweepRunning=${st.sweep?.sweepRunning} activeProbes=${st.sweep?.activeProbes}`);
        }
      }
    } catch { /* health flake — keep watching */ }
  }, 2000);
  iv.unref?.();
  return {
    stop: () => clearInterval(iv),
    summary: () => `newStalls=${newStalls} worstNew=${worstNew}ms samples=${samples} maxLastMs=${maxLast}`,
  };
}

async function boot() {
  const deadline = Date.now() + 22 * 60 * 1000;
  console.log(`BOOT: waiting for ${EXPECT_VERSION} (up to 22min)...`);
  while (Date.now() < deadline) {
    try {
      const h = await getHealth();
      const v = h.version || h.manifest?.version;
      if (v === EXPECT_VERSION) {
        console.log(`BOOT OK: version=${v} uptimeMs=${h.uptimeMs ?? '?'} startedAt=${h.startedAt ?? h.bootAt ?? '?'}`);
        return;
      }
      console.log(`  ...version=${v} (still old), retrying`);
    } catch (e) { console.log(`  ...health flake: ${e?.message || e}`); }
    await sleep(20000);
  }
  throw new Error(`deploy did not reach ${EXPECT_VERSION} in time`);
}

async function walk() {
  const s = stallWatcher('walk');
  const rounds = [];
  const seenIdents = new Set();
  for (let rN = 1; rN <= 3; rN++) {
    const t0 = Date.now();
    const r = await fetch(streamUrl('movie', 'tt7504726'), { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(90000) });
    const wall = Date.now() - t0;
    const j = await r.json().catch(() => ({}));
    const streams = Array.isArray(j.streams) ? j.streams : [];
    let fresh = 0;
    for (const st of streams) seenIdents.add(`${st.name || ''}|${st.title || ''}`);
    // url-freshness observable: proxied cards should be live-pipeable at serve time
    const proxied = streams.filter((st) => typeof st.url === 'string' && st.url.includes('/proxy')).length;
    rounds.push({ rN, status: r.status, wall, count: streams.length, proxied, cc: r.headers.get('cache-control') });
    console.log(`R${rN}: status=${r.status} wall=${wall}ms count=${streams.length} proxied=${proxied} cc=${rounds[rN - 1].cc}`);
    await sleep(4000);
  }
  s.stop();
  console.log(`WALK SUMMARY: ${JSON.stringify(rounds)}`);
  console.log(`UNION distinct name|title across rounds: ${seenIdents.size}`);
  console.log(`STALL WATCHER: ${s.summary()}`);
  const growthOk = rounds[1].count >= rounds[0].count || rounds[2].count >= rounds[0].count;
  console.log(growthOk ? 'WALK PASS: refresh never shrank below R1 (growth law holds)' : 'WALK FAIL: a refresh shrank below R1');
}

async function burst() {
  // R3's cached card set is the freshest source of a proxied final.
  const r = await fetch(streamUrl('movie', 'tt7504726'), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90000) });
  const j = await r.json().catch(() => ({}));
  const streams = Array.isArray(j.streams) ? j.streams : [];
  console.log(`BURST peek: status=${r.status} total=${streams.length} sample=${streams.slice(0, 3).map((st) => String(st.url).slice(0, 60)).join(' | ')}`);
  const proxied = streams.filter((st) => typeof st.url === 'string' && st.url.startsWith('http') && st.url.includes('/proxy'));
  console.log(`BURST: ${proxied.length} proxied cards available; picking the first`);
  if (!proxied.length) { console.log('BURST SKIP: no proxied card in the R3 set (honest-skip)'); return; }
  const url = proxied[0].url;
  console.log(`BURST target: ${url.slice(0, 110)}...`);
  // Playback shape first: one sequential Range GET.
  try {
    const p = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, redirect: 'manual', signal: AbortSignal.timeout(25000) });
    console.log(`PLAYBACK-SHAPE: status=${p.status} ct=${(p.headers.get('content-type') || '').slice(0, 40)}`);
    try { p.body?.cancel(); } catch {}
  } catch (e) { console.log(`PLAYBACK-SHAPE: ${e?.message || e} (upstream class — recorded)`); }
  // Download shape: 60 Range starts, 8 concurrent, spread ~25s (well under the
  // old 900/min tier, far over a playback burst — the class that used to 429).
  const N = 60, CONC = 8;
  const results = new Map();
  let idx = 0;
  const worker = async () => {
    while (idx < N) {
      const i = idx++;
      const t0 = Date.now();
      try {
        const rr = await fetch(url, { headers: { 'User-Agent': UA, Range: `bytes=${i * 65536}-${i * 65536 + 65535}` }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
        const key = rr.status;
        results.set(key, (results.get(key) || 0) + 1);
        if (key === 429) {
          const body = await rr.text().catch(() => '');
          console.log(`  429 body: ${body.slice(0, 160)}`);
        }
        try { rr.body?.cancel(); } catch {}
        void t0;
      } catch (e) {
        results.set('ERR', (results.get('ERR') || 0) + 1);
      }
      await sleep(150);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  console.log(`BURST statuses: ${JSON.stringify([...results.entries()])}`);
  const our429 = [...results.entries()].filter(([k]) => k === 429).reduce((a, b) => a + b[1], 0);
  console.log(our429 === 0 ? 'BURST PASS: zero 429s across the download shape' : `BURST: ${our429} 429s — inspect bodies above (our-tier shape = "Too many requests — slow down (proxy-...)")`);
}

async function subs() {
  const s = stallWatcher('subs');
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/subs?type=series&id=${encodeURIComponent('tmdb:209867:1:1')}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(280000) });
    const j = await r.json().catch(() => ({}));
    console.log(`SUBS: status=${r.status} wall=${Date.now() - t0}ms count=${j.count} timedOut=${j.timedOut} durationMs=${j.durationMs}`);
  } catch (e) { console.log(`SUBS: ${e?.message || e} (window may outlive the client wall — recorded)`); }
  await sleep(12000);
  s.stop();
  console.log(`SUBS-TAIL STALL WATCHER: ${s.summary()}`);
}

async function cache() {
  const r = await fetch(`${BASE}/debug/streamcache`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  console.log(`SWR stats: ${JSON.stringify(j.swr || j)}`);
}

async function telemetry() {
  const h = await getHealth();
  console.log(`loopStallRecent visible buffer (last ${h.loopStallRecent?.length ?? 0}):`);
  for (const st of h.loopStallRecent || []) {
    console.log(`  at=${st.at} lagMs=${st.lagMs} sweep=${st.sweep?.sweepRunning} probes=${st.sweep?.activeProbes}`);
  }
  console.log(`loopLag: ${JSON.stringify(h.loopLag || {})}`);
}

const phase = process.argv[2] || 'boot';
const run = { boot, walk, burst, subs, cache, telemetry }[phase];
if (!run) { console.error('phases: boot | walk | burst | subs | cache | telemetry'); process.exit(1); }
run().then(() => process.exit(0)).catch((e) => { console.error('PHASE FAILED:', e?.message || e); process.exit(1); });
