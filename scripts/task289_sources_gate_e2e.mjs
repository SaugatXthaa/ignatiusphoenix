#!/usr/bin/env node
// Task 289 — regression suite for the legacy `sources=` gate retirement.
// User report (screenshot img_5201): "only 4 streams" for Obsession (2026)
// tt37287335 — measured root cause: a stale Task-94-era install whose player
// echoes `?sources=vixsrc,hindmovie` on every request, and the server honored
// that echo as a whitelist → frozen 4-card payload (exact reproduction on
// prod). Fix: the legacy param no longer gates on ANY request; selection
// authority = source_<id>=on keys (store snapshot on sync hit, else query)
// with the fail-open default (full registry).
//
// Proves locally (real boot, real scrapers):
//   A. ?sources=vixsrc,hindmovie round is NOT gated — cards arrive from
//      sources beyond the echoed pair (the user-facing fix).
//   B. ?source_vixsrc=on still isolates to VixSrc — the current selection
//      mechanism is untouched.
//   C. the pipe-separated legacy form neither crashes nor gates.
//   D. bare round (no params) stays the fail-open full registry.

import { spawn } from 'child_process';

const PORT = 7189;
const BASE = `http://127.0.0.1:${PORT}`;
const MOVIE = 'tt37287335'; // Obsession (2026) — the reported title
const proc = spawn('node', ['src/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
let bootLog = '';
proc.stdout.on('data', (c) => { bootLog += c; });
proc.stderr.on('data', (c) => { bootLog += c; });

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitBoot() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return true; } catch {}
    await sleep(500);
  }
  return false;
}

function sourceLabels(streams) {
  // formatter cards carry the source label in the name line:
  // "🐦‍🔥 PhoeniX · 1080p · VixSrc · Nuvio" → the SOURCE label is the first
  // segment AFTER the quality tier (segs[2]); later segments (Nuvio, server
  // names like HubCloud/Miami) are provider/host suffixes, not sources.
  const labels = new Set();
  for (const s of streams) {
    const segs = String(s.name || '').split('·').map((x) => x.trim()).filter(Boolean);
    if (segs.length >= 3) labels.add(segs[2]);
    else if (segs.length === 2) labels.add(segs[1]);
  }
  return labels;
}

async function main() {
  if (!(await waitBoot())) { console.error('BOOT FAILED\n' + bootLog.slice(-2000)); process.exit(1); }
  console.log(`boot OK — ${BASE}\n`);

  // ── A. the user-facing fix: legacy echo no longer gates ──
  console.log('── A. legacy ?sources= echo ignored ──');
  {
    const r = await fetch(`${BASE}/stream/movie/${MOVIE}.json?sources=vixsrc,hindmovie`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    const streams = j.streams || [];
    const labels = sourceLabels(streams);
    const beyondEcho = [...labels].filter((l) => !/vixsrc|hindmovie/i.test(l));
    ok('round returns 200', r.status === 200);
    ok('round NOT gated to the echoed pair (>4 cards)', streams.length > 4, `${streams.length} cards`);
    ok('cards from sources beyond vixsrc/hindmovie', beyondEcho.length > 0, `beyond: ${beyondEcho.slice(0, 6).join(', ')}`);
    ok('server logged the ignored echo', bootLog.includes('legacy sources= echo ignored'));
  }

  // ── B. current selection mechanism intact ──
  console.log('── B. source_<id>=on isolation intact ──');
  {
    const r = await fetch(`${BASE}/stream/movie/${MOVIE}.json?source_vixsrc=on`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    const streams = j.streams || [];
    const labels = sourceLabels(streams);
    const nonVix = [...labels].filter((l) => !/vixsrc/i.test(l));
    ok('vixsrc-only round 200 + cards', r.status === 200 && streams.length > 0, `${streams.length} cards`);
    ok('all cards labeled VixSrc', nonVix.length === 0, `nonVix: ${nonVix.slice(0, 5).join(', ')}`);
  }

  // ── C. pipe form: no crash, no gate ──
  console.log('── C. pipe-separated legacy form inert ──');
  {
    const r = await fetch(`${BASE}/stream/movie/${MOVIE}.json?sources=vixsrc|hindmovie`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    ok('pipe-form round 200 with cards', r.status === 200 && (j.streams || []).length > 4, `${(j.streams || []).length} cards`);
  }

  // ── D. bare round unchanged ──
  console.log('── D. bare round fail-open ──');
  {
    const r = await fetch(`${BASE}/stream/movie/${MOVIE}.json`, { signal: AbortSignal.timeout(120000) });
    const j = await r.json();
    ok('bare round 200 with cards', r.status === 200 && (j.streams || []).length > 0, `${(j.streams || []).length} cards`);
  }

  proc.kill('SIGTERM');
  console.log(`\n=== RESULT: ${pass} pass, ${fail} fail ===`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('SUITE ERROR', e); proc.kill('SIGTERM'); process.exit(1); });
