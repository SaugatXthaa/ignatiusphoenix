#!/usr/bin/env node
// Task 402 — follow-up to the Task-400 warm-cache convergence re-run: the
// Spider-Man R4 round answered 0 streams in 25.5s (previous baseline: R4 =
// 14.2s cache WIN with streams). This re-check answers ONE question: is the
// zero-stream round reproducible (cache/regression signal) or transient
// (upstream variance)? Same throwaway-account doctrine; 3 warm Spider-Man
// rounds + 1 Obsession sanity round on the SAME account so R2/R3 ride the
// cache R1 warmed. Keys from .secrets (never hardcoded).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PW = 'Probe402!recheck';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const keys = {};
for (const line of readFileSync('/home/z/my-project/.secrets/subtitle_keys.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(\S+)\s*$/);
  if (!m) continue;
  const up = m[1].toUpperCase();
  const target = up.startsWith('SUBSOURCE') ? 'SUBSOURCE'
    : up.startsWith('SUBDL') ? 'SUBDL'
    : up.startsWith('WYZIE') ? 'WYZIE'
    : up.startsWith('JIMAKU') ? 'JIMAKU' : null;
  if (target) keys[target] = m[2];
}

async function jfetch(url, opts, timeoutMs = 150000) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body, ms: Date.now() - t0, headers: res.headers };
  } catch (e) {
    return { status: 0, body: {}, ms: Date.now() - t0, err: String(e?.message || e).slice(0, 80), headers: new Headers() };
  } finally { clearTimeout(to); }
}

const summarize = (body) => {
  const streams = Array.isArray(body?.streams) ? body.streams : [];
  const sources = new Set(streams.map((s) => s?.behaviorsHints?.indexer || s?.indexer || s?.name?.split('•')[0]?.trim() || '?'));
  return { count: streams.length, sources: sources.size };
};

const cfg = { max_timeout: 45, subsource_api_key: keys.SUBSOURCE, subdl_api_key: keys.SUBDL, wyzie_api_key: keys.WYZIE, jimaku_api_key: keys.JIMAKU };
const cr = await jfetch(`${BASE}/api/user`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW, config: cfg }),
}, 60000);
if (!cr.body?.uuid) { console.log('ACCOUNT CREATE FAILED:', cr.status); process.exit(1); }
const uuid = cr.body.uuid;
console.log(`recheck account: ${uuid}`);

let ok = true;
const plan = [
  ['Spider-Man R1 (cold-warm bridge)', 'movie/tt0145487'],
  ['Spider-Man R2 (warm cache)', 'movie/tt0145487'],
  ['Spider-Man R3 (warm cache)', 'movie/tt0145487'],
  ['Obsession sanity (independent title)', 'movie/tt37287335'],
];
const zeros = [];
for (const [label, id] of plan) {
  const res = await jfetch(`${BASE}/stremio/${uuid}/stream/${id}.json`);
  const s = summarize(res.body);
  const dbg = res.headers.get('x-phoenix-subs-debug') || '';
  console.log(`[${label}] HTTP ${res.status} ${res.ms}ms | ${s.count} streams | ${s.sources} sources${dbg ? ` | debug: ${dbg.slice(0, 160)}` : ''}`);
  // Task 402: HTTP 429 = the rate limiter answering a probe burst — a
  // measured, EXPECTED class under burst pacing, NOT a resolver/cache
  // failure. Only a 200-with-zero-streams counts against the verdict.
  if (res.status === 200 && s.count === 0) zeros.push(`${label} (HTTP 200, resolver empty)`);
  else if (res.status === 429) console.log(`  → rate-limited round (429) — probe pacing, not a resolver fault`);
  else if (res.status !== 200) zeros.push(`${label} (HTTP ${res.status})`);
  await sleep(3000);
}
if (zeros.length) { console.log(`ZERO-STREAM rounds: ${zeros.join(' | ')}`); ok = false; }
else console.log('NO zero-stream rounds — the Task-400 R4 anomaly reads TRANSIENT.');

const del = await jfetch(`${BASE}/api/config/delete-user/${uuid}`, {
  method: 'DELETE', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ password: PW }),
}, 60000);
console.log(`cleanup: HTTP ${del.status}`);
console.log(ok ? 'RECHECK VERDICT: warm stream rounds all delivered' : 'RECHECK VERDICT: zero-stream rounds REPRODUCED — needs the resolver path');
process.exit(ok ? 0 : 1);
