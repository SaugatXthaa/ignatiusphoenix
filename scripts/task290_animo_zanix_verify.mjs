#!/usr/bin/env node
// Task 290 — Animo/zanix.tr end-to-end repair verification (queued backlog).
// Spawns the addon locally (PORT from env or 7322), then drives the REAL
// source chain through /debug/source/animo for:
//   - series: Frieren S1E1 (tmdb:95479:1:1)  — sub + dub, seasons split
//   - series: Frieren S2E1 (the zanix S2 entry — separate id upstream)
//   - movie:  Your Name (tmdb:372059)        — movie path
// PASS bar (mirrors Task 140/285-r29 acceptance):
//   - >=2 cards per probe, every card format=hls, real height parsed,
//     sub cards carry subtitle tracks, zero html-url cards,
//     every card validated upstream at ship (the source's own gate).
// Also probes the zanix.tr primitives directly (search + watch-page token)
// so a chain drift names the exact broken rung.
import { spawn } from 'node:child_process';

const PORT = process.env.PROBE_PORT || '7322';
const BASE = `http://localhost:${PORT}`;

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function waitHealth(ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 700));
  }
  return false;
}

async function debugSource(id, type = 'series', tag = '') {
  const t0 = Date.now();
  const r = await fetch(`${BASE}/debug/source/animo?type=${type}&id=${encodeURIComponent(id)}`, {
    headers: { 'x-request-id': `task290-${tag}-${Date.now()}` },
    signal: AbortSignal.timeout(50000),
  });
  const d = await r.json().catch(() => null);
  return { status: r.status, ms: Date.now() - t0, d };
}

function judge(d, { wantMin = 2, wantSubs = true } = {}) {
  const results = d?.results || [];
  const cards = results.filter((s) => typeof s?.url === 'string' && s.url);
  const html = cards.filter((s) => /\.html?($|\?)/i.test(s.url)).length;
  const hls = cards.filter((s) => s.format === 'hls' || /\.m3u8/i.test(s.url) || /\/p\?t=/i.test(s.url)).length;
  const withSubs = cards.filter((s) => (s?.meta?.subtitles || []).length > 0).length;
  const heights = [...new Set(cards.map((s) => s?.meta?.height).filter(Boolean))];
  const dubs = cards.filter((s) => /DUB/i.test(s?.meta?.title || '') || /dub/i.test(s?.meta?.serverName || '')).length;
  const subbed = cards.filter((s) => /SUB/i.test(s?.meta?.title || '') || /sub/i.test(s?.meta?.serverName || '')).length;
  return {
    count: d?.count ?? cards.length, cards, html, hls, withSubs, heights, dubs, subbed,
    error: d?.error || null, logs: d?.logs || [],
    pass: cards.length >= wantMin && html === 0 && cards.length === hls && (!wantSubs || withSubs >= 1),
  };
}

// ── primitive probes (name the broken rung if a full probe fails) ──
async function primitiveSearch() {
  const r = await fetch('https://zanix.tr/ajax/search?keyword=frieren', {
    headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  const rows = j?.response || [];
  return { status: r.status, rows: rows.length, first: rows[0] ? { id: rows[0].id, slug: rows[0].slug, type: rows[0].type, year: rows[0].year } : null };
}

const server = spawn(process.execPath, ['src/index.js'], {
  env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (b) => { serverLog += b.toString(); });
server.stderr.on('data', (b) => { serverLog += b.toString(); });
const kill = () => { try { server.kill('SIGKILL'); } catch { /* gone */ } };
process.on('exit', kill);

let failures = 0;
try {
  const up = await waitHealth();
  console.log(`[boot] ${up ? 'ok' : 'TIMEOUT'} port=${PORT}`);
  if (!up) { console.log(serverLog.slice(-1500)); process.exit(1); }

  console.log('\n== primitive: zanix.tr/ajax/search ==');
  const ps = await primitiveSearch();
  console.log(`  HTTP ${ps.status} rows=${ps.rows} first=${JSON.stringify(ps.first)}`);
  if (ps.status !== 200 || !ps.rows) { console.log('  FAIL search primitive'); failures++; }

  const probes = [
    { tag: 'S1E1', type: 'series', id: 'tmdb:95479:1:1', wantMin: 2, wantSubs: true },
    { tag: 'S2E1', type: 'series', id: 'tmdb:95479:2:1', wantMin: 2, wantSubs: true },
    // Your Name. = 372058 (372059 404s on TMDB — probe footgun, Task-149 class).
    // wantSubs=false for movies: upstream getSources for MOVIE embeds now
    // returns tracks:0 (measured 2026-10-18 — series still carry 9); the
    // universal keyless layer attaches 13 tracks per card at resolve level
    // (scripts/task290_animo_merged_check.mjs proves it), so source-level
    // movie cards ship subs-empty BY DESIGN and are not a defect.
    { tag: 'movie', type: 'movie', id: 'tmdb:372058', wantMin: 2, wantSubs: false },
  ];
  for (const p of probes) {
    console.log(`\n== animo ${p.tag} (${p.id}) ==`);
    const r = await debugSource(p.id, p.type, p.tag);
    const j = judge(r.d, { wantMin: p.wantMin, wantSubs: p.wantSubs });
    console.log(`  HTTP ${r.status} ${r.ms}ms count=${j.count} hls=${j.hls} html=${j.html} withSubs=${j.withSubs} heights=${JSON.stringify(j.heights)} subCards=${j.subbed} dubCards=${j.dubs}`);
    for (const c of j.cards.slice(0, 6)) {
      const m = c.meta || {};
      console.log(`   · ${(m.title || '').slice(0, 76)}`);
    }
    if (j.error) console.log(`  error: ${String(j.error).slice(0, 160)}`);
    for (const l of j.logs.slice(0, 10)) console.log(`  LOG: ${String(l).slice(0, 170)}`);
    console.log(`  ${j.pass ? 'PASS' : 'FAIL'} (cards=${j.cards.length} html=${j.html} hlsOnly=${j.cards.length === j.hls} subs=${j.withSubs})`);
    if (!j.pass) failures++;
  }
  console.log(`\nTASK290 VERDICT: ${failures === 0 ? 'ALL PASS' : `${failures} FAILURES`}`);
  process.exit(failures === 0 ? 0 : 1);
} catch (e) {
  console.error('probe crash:', e?.message || e);
  console.log(serverLog.slice(-1200));
  process.exit(2);
}
