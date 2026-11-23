#!/usr/bin/env node
// Task 611 e2e (local, REAL /stream path) — the owner's exact scenario:
// a short client budget (15s, the owner's own Load-timeout setting) ships a
// starved round 1; the background tails land in the NEW process-local tier;
// round 2 (same install identity, same title) pre-resolves them INSTANTLY and
// the response grows — the "refresh 3-4 times" complaint, now deterministic.
//
// Boots its own server on :7331 with NO DATABASE_URL (the durable tier is
// disabled locally) so the memory tier is proven standing alone. Pins:
//   A. Round 1 under a 15s budget returns 200 (partial, honest).
//   B. After the tail window, round 2 returns MORE streams than round 1.
//   C. Round 2 rode the memory tier: /debug/streamcache mem.hits ≥ 1 and
//      mem.entries grew (stores > 0).
//   D. The resolver log shows the pre-resolve line on round 2.
//   E. No 5xx anywhere; both responses are valid stream payloads.

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 7331;
const BASE = `http://127.0.0.1:${PORT}`;
const ID = 'tt0371746'; // Iron Man — a warm multi-source title
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ''}`); }
};

console.log('== Task 611 memtier e2e (local :7331, DB off) ==');
const srv = spawn('node', ['src/index.js'], {
  cwd: new URL('.', import.meta.url).pathname ? process.cwd() : undefined,
  env: { ...process.env, PORT: String(PORT), STREAM_CACHE_DB: '0', STREAM_CACHE_MEM: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));

try {
  // boot wait
  let up = false;
  for (let i = 0; i < 45; i++) {
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) { up = true; break; }
    } catch { /* booting */ }
    await sleep(1000);
  }
  t('server booted', up);
  if (!up) throw new Error('no server');

  // ── round 1: the owner's 15s budget ──
  const u1 = `${BASE}/stream/movie/${ID}.json?max_timeout=15`;
  const r1 = await fetch(u1, { signal: AbortSignal.timeout(60000) });
  const j1 = await r1.json();
  const n1 = (j1.streams || []).length;
  t(`A. round 1 (15s budget): 200 + ${n1} streams (partial, honest)`, r1.status === 200 && n1 >= 0);

  // ── the tail window: background chains land in the memory tier ──
  console.log('      waiting 40s for the background tails to flush into the memory tier…');
  await sleep(40000);

  // ── round 2: same install identity, same title ──
  const r2 = await fetch(u1, { signal: AbortSignal.timeout(60000) });
  const j2 = await r2.json();
  const n2 = (j2.streams || []).length;
  t(`B. round 2: ${n2} streams > round 1's ${n1} (the refresh GROWS)`, r2.status === 200 && n2 > n1, `n1=${n1} n2=${n2}`);

  // ── the tier's own telemetry ──
  const sc = await (await fetch(`${BASE}/debug/streamcache`)).json();
  t('C. memory tier live: stores > 0, hits ≥ 1, entries > 0', sc.mem && sc.mem.stores > 0 && sc.mem.hits >= 1 && sc.mem.entries > 0, JSON.stringify(sc.mem));
  t('C2. DB tier honestly disabled locally (enabled=false, no writes)', sc.enabled === false && sc.writesOk === 0, `enabled=${sc.enabled} writesOk=${sc.writesOk}`);

  // ── the resolver's pre-resolve line ──
  const log = srvLog.join('');
  const pre = log.match(/StreamResolver: pre-resolved (\d+) source\(s\) \/ (\d+) cards from the persistent cache/);
  t(`D. resolver pre-resolve line fired${pre ? ` (${pre[1]} sources / ${pre[2]} cards)` : ''}`, !!pre);
  t('E. no 5xx', r1.status < 500 && r2.status < 500);
} catch (e) {
  fail++;
  console.log('FAIL  e2e harness error —', String(e && e.message || e));
} finally {
  try { srv.kill('SIGKILL'); } catch { /* done */ }
}
console.log(`\nTask 611 memtier e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
