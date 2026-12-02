#!/usr/bin/env node
// Task 655 — LOCAL BOOT VERIFY of the eager hydrate on the exact prod path,
// in the REAL deploy shape: boot #1 runs a cold /stream round (its flush
// lands card rows under the request's TRUE install scope), the server
// reboots on the same DB (the deploy-reboot scenario), and boot #2 must
// prove: (a) the eager hydrate fires PRE-REQUEST (eager.runs>0, mem
// populated from the durable rows, no user request yet), (b) the boot-#2
// first /stream round answers MEM-FIRST (mem.hits increments, the store's
// lazy hydrates counter stays 0 — no Turso coin-flip inside the round).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = '/home/z/my-project/phoenix-analysis';
const require_ = createRequire(import.meta.url);
const libsql = require_('@libsql/client');

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'task655boot-'));
const dbPath = path.join(tmpDir, 'boot.db');
const dbUrl = `file://${dbPath}`;
const PORT = 7101;
const BASE = `http://127.0.0.1:${PORT}`;
const NOW = Date.now();

// Seed ONLY the cacheKeeper hot-keys kv row (what persistHotKeys writes).
const client = libsql.createClient({ url: dbUrl });
await client.execute(`CREATE TABLE IF NOT EXISTS stream_cache (
  content_key TEXT NOT NULL, source_id TEXT NOT NULL, data BLOB NOT NULL,
  ts INTEGER NOT NULL, ttl_ms INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (STRFTIME('%Y-%m-%d %H:%M:%S','now')),
  PRIMARY KEY (content_key, source_id))`);
const kvList = [{ key: 'movie:tt7504726', type: 'movie', rawId: 'tt7504726', lastAt: NOW - 30_000, lastWarmedAt: 0, warmCount: 0 }];
const { gzipSync } = await import('node:zlib');
await client.execute({
  sql: 'INSERT INTO stream_cache (content_key, source_id, data, ts, ttl_ms) VALUES (?,?,?,?,?)',
  args: ['__keeper:hotkeys:v1', 'kv', gzipSync(JSON.stringify({ v: kvList }), { level: 9 }), NOW - 30_000, 7 * 24 * 3600 * 1000],
});
console.log('seeded kv row at', dbUrl);

function boot(tag) {
  const child = spawn('node', ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: dbUrl, RENDER_EXTERNAL_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  child.stdout.on('data', (d) => logs.push(d.toString()));
  child.stderr.on('data', (d) => logs.push(d.toString()));
  console.log(`[${tag}] pid=${child.pid}`);
  return { child, logs };
}
async function waitUp() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(3000) }); if (r.ok) return true; } catch { /* settling */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}
const streamcache = async () => (await fetch(`${BASE}/debug/streamcache`, { signal: AbortSignal.timeout(5000) })).json();

// ── BOOT 1: cold round under the request's TRUE install scope ──
let { child: c1, logs: l1 } = boot('boot1');
if (!await waitUp()) { console.error('boot1 never came up'); console.error(l1.join('').slice(-2500)); process.exit(1); }
const req0 = Date.now();
let cards1 = -1;
try {
  const j = await (await fetch(`${BASE}/stream/movie/tt7504726.json`, { signal: AbortSignal.timeout(90_000) })).json();
  cards1 = Array.isArray(j?.streams) ? j.streams.length : -1;
} catch (e) { console.error('boot1 stream error:', String(e).slice(0, 120)); }
console.log(`[boot1] cold round: ${cards1} cards in ${((Date.now() - req0) / 1000).toFixed(1)}s`);
// wait past the 3s write debounce so the flush lands durable rows
await new Promise((r) => setTimeout(r, 5000));
const sc1 = await streamcache();
console.log('[boot1] durable writes queued/ok:', sc1.writesQueued, '/', sc1.writesOk, '| mem keys:', sc1.mem.keys);
c1.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 1200));
if (!(sc1.writesOk > 0)) { console.error('boot1 flush never landed — cannot test boot2'); process.exit(1); }

// ── BOOT 2: the deploy-reboot — eager hydrate must fire PRE-REQUEST ──
let { child: c2, logs: l2 } = boot('boot2');
if (!await waitUp()) { console.error('boot2 never came up'); console.error(l2.join('').slice(-2500)); process.exit(1); }
let eager = null;
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    const c = await streamcache();
    if (c.eager && c.eager.runs > 0) { eager = c.eager; break; }
  } catch { /* settling */ }
}
const pre = await streamcache();
console.log('[boot2] eager block (PRE-REQUEST):', JSON.stringify(eager));
console.log('[boot2] mem tier (PRE-REQUEST):', JSON.stringify(pre.mem));
const eagerFired = eager && eager.keys > 0 && eager.lastEntries > 0 && pre.mem.entries > 0 && pre.mem.hits === 0;

// the boot-2 FIRST /stream round must answer mem-first
const req1 = Date.now();
let cards2 = -1;
try {
  const j = await (await fetch(`${BASE}/stream/movie/tt7504726.json`, { signal: AbortSignal.timeout(90_000) })).json();
  cards2 = Array.isArray(j?.streams) ? j.streams.length : -1;
} catch (e) { console.error('boot2 stream error:', String(e).slice(0, 120)); }
const wall2 = Date.now() - req1;
const post = await streamcache();
console.log(`[boot2] first round: ${cards2} cards in ${(wall2 / 1000).toFixed(1)}s`);
console.log('[boot2] mem tier (POST-REQUEST):', JSON.stringify(post.mem));
console.log('[boot2] lazy hydrates counter:', post.hydrates, '(mem-first ⇒ unchanged at 0)');
const memFirst = post.mem.hits > 0 && post.hydrates === 0;

console.log('--- keeper log lines (boot2) ---');
for (const l of l2.join('').split('\n')) if (l.includes('cache-keeper')) console.log('  ', l.slice(0, 190));

console.log('--- verdict ---');
console.log('eager fired pre-request:', !!eagerFired, '| mem-first first round:', memFirst);
c2.kill('SIGKILL');
rmSync(tmpDir, { recursive: true, force: true });
process.exit(eagerFired && memFirst ? 0 : 1);
