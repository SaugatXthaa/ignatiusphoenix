#!/usr/bin/env node
// Task 190 — follow-up recovery pass for the three Task 188/189 upstream-state
// zeros: anisnatch (anime hub, "empty resolve" class), nxsha (0 both tiers,
// mirror 429 cooldown class), multishows (relay-ladder NETERR class).
//
// TIER A — direct upstream reachability from the sandbox egress (root causes:
//   site itself vs the public CORS relays both scrapers depend on off-Render).
// TIER B — the real prod shipping path via /debug/source/:id (bypasses cache,
//   captures scraper logs) + /debug/multishows-trace for the relay internals.
//
// Probe discipline (Task 149 footgun): series probes always carry :s:e.
// anisnatch is anime-only → its recovery signal is an ANIME title
// (tt22248376 Frieren S1E1); the Inception movie row is a baseline-only row.
import fs from 'fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task190_recovery.json';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const results = { tierA: [], tierB: [], trace: null, at: new Date().toISOString() };

function push(kind, row) {
  results[kind].push(row);
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
}

// ─── TIER A: direct upstream reachability ────────────────────────────────────
async function probeSite(name, url, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
      ...opts,
    });
    const reader = r.body.getReader();
    const { value } = await reader.read();
    try { reader.cancel().catch(() => {}); } catch {}
    const head = value ? Buffer.from(value).slice(0, 300).toString('utf8') : '';
    const ms = Date.now() - t0;
    const row = {
      name, url, status: r.status, ms,
      cf: r.headers.get('server') || '',
      shape: /^\s*<\s*(!DOCTYPE|html)/i.test(head) ? 'html' : (head.trim().startsWith('{') ? 'json' : head.slice(0, 40)),
      verdict: r.status >= 200 && r.status < 400 ? 'UP' : 'BLOCKED',
    };
    console.log(`[A] ${row.verdict.padEnd(8)} ${name.padEnd(14)} ${r.status} ${ms}ms ${row.shape}`);
    return row;
  } catch (e) {
    const row = { name, url, status: null, ms: Date.now() - t0, verdict: 'NETERR', error: String(e?.cause?.code || e?.message || e).slice(0, 60) };
    console.log(`[A] ${row.verdict.padEnd(8)} ${name.padEnd(14)} ${row.error}`);
    return row;
  }
}

// Relay ladder health — each relay fetching a small stable text target
async function probeRelay(name, relayUrl) {
  const t0 = Date.now();
  try {
    const r = await fetch(relayUrl, { signal: AbortSignal.timeout(13000) });
    const reader = r.body.getReader();
    const { value } = await reader.read();
    try { reader.cancel().catch(() => {}); } catch {}
    const ms = Date.now() - t0;
    const row = { name, status: r.status, ms, verdict: r.status === 200 && value?.length ? 'UP' : `HTTP-${r.status}` };
    console.log(`[A] ${row.verdict.padEnd(8)} relay:${name.padEnd(11)} ${r.status} ${ms}ms`);
    return row;
  } catch (e) {
    const row = { name, status: null, ms: Date.now() - t0, verdict: 'NETERR', error: String(e?.cause?.code || e?.message || e).slice(0, 60) };
    console.log(`[A] ${row.verdict.padEnd(8)} relay:${name.padEnd(11)} ${row.error}`);
    return row;
  }
}

console.log('=== TIER A: direct upstreams (sandbox egress) ===');
push('tierA', await probeSite('anisnatch.top', 'https://anisnatch.top/'));
push('tierA', await probeSite('nxsha.space', 'https://nxsha.space/'));
push('tierA', await probeSite('web.nxsha.app', 'https://web.nxsha.app/'));
push('tierA', await probeSite('multishows.top', 'https://multishows.top/'));
push('tierA', await probeRelay('allorigins', 'https://api.allorigins.win/raw?url=https%3A%2F%2Fexample.com'));
push('tierA', await probeRelay('codetabs', 'https://api.codetabs.com/v1/proxy?quest=https://example.com'));
push('tierA', await probeRelay('cors.lol', 'https://api.cors.lol/?url=https://example.com'));
push('tierA', await probeRelay('corsproxy', 'https://api.corsproxy.io/?url=https://example.com'));

// ─── TIER B: prod shipping path ──────────────────────────────────────────────
const PROBES = [
  // [sourceId, type, id, note]
  ['anisnatch', 'series', 'tt22248376:1:1', 'anime catalog = the real recovery signal'],
  ['anisnatch', 'movie', 'tt1375666', 'baseline row (anime-only site; zero is expected even when healthy)'],
  ['nxsha', 'series', 'tt22248376:1:1', 'anime tier'],
  ['nxsha', 'movie', 'tt1375666', 'movie tier'],
  ['multishows', 'movie', 'tt1375666', 'provider+fallback chain'],
  ['multishows', 'series', 'tt0903747:1:1', 'series chain'],
];

console.log('\n=== TIER B: prod /debug/source (sequential, cached-bypass) ===');
for (const [id, type, pid, note] of PROBES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${id}?type=${type}&id=${pid}`, { signal: AbortSignal.timeout(115000) });
    const j = await r.json();
    const ms = Date.now() - t0;
    const row = {
      id, type, pid, note, count: j.count ?? null, ms,
      logs: (j.logs || []).slice(0, 12),
      verdict: (j.count ?? 0) > 0 ? 'RECOVERED_END_TO_END' : 'STILL_ZERO',
    };
    push('tierB', row);
    console.log(`[B] ${row.verdict.padEnd(20)} ${id.padEnd(10)} ${type.padEnd(7)} count=${String(row.count).padEnd(4)} ${ms}ms`);
    for (const l of row.logs.slice(0, 6)) console.log(`      | ${l}`);
  } catch (e) {
    push('tierB', { id, type, pid, note, count: null, ms: Date.now() - t0, verdict: 'PROBE_ERROR', error: String(e?.message || e).slice(0, 60) });
    console.log(`[B] PROBE_ERROR ${id} ${type}: ${e?.message || e}`);
  }
  await new Promise(r2 => setTimeout(r2, 5000));
}

// ─── multishows relay trace ───────────────────────────────────────────────────
console.log('\n=== multishows relay trace ===');
try {
  const r = await fetch(`${BASE}/debug/multishows-trace`, { signal: AbortSignal.timeout(30000) });
  const j = await r.json();
  results.trace = j;
  fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
  console.log(JSON.stringify(j).slice(0, 800));
} catch (e) {
  results.trace = { error: String(e?.message || e).slice(0, 60) };
  console.log('trace error:', e?.message || e);
}

// ─── verdict summary ──────────────────────────────────────────────────────────
const bySource = {};
for (const row of results.tierB) {
  bySource[row.id] = bySource[row.id] || [];
  bySource[row.id].push(`${row.type}=${row.count ?? 'ERR'}`);
}
console.log('\n=== SUMMARY ===');
for (const [id, counts] of Object.entries(bySource)) {
  const recovered = results.tierB.some(r => r.id === id && r.verdict === 'RECOVERED_END_TO_END');
  console.log(`${id.padEnd(11)} ${recovered ? 'RECOVERED' : 'STILL_DOWN'}  (${counts.join(', ')})`);
}
