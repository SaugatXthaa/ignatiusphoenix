#!/usr/bin/env node
// Task 448 — ravok flap-fallback frequency watch (owner: "Watch how often
// ravok's flap-fallback actually fires").
//
// The animesalt ravok chain is the PRIMARY server family; megaplay rows are
// the fallback family (Task 447 made them ship ALONGSIDE ravok when healthy,
// and as the honest remaining servers when the ravok chain flaps-fails).
// This watcher measures, from OUTSIDE production, how often each cycle the
// primary fails and the fallback serves:
//   verdict per probe =
//     primary   — a ravok card came back (chain answered)
//     fallback  — megaplay rows only (the flap-fallback FIRED)
//     zero      — nothing (both families down — the Task-446 hard-zero class)
// Every cycle appends to scripts/task448_ravok_fallback_watch.json with
// running fire-rate stats. Read-only w.r.t. the addon: pure /debug/source
// probes, no state mutated. Exit 0 always (a watcher must never cron-fail);
// findings land in the JSON + stdout for the cron agent to relay.

import fs from 'node:fs';

const PROD = process.env.RAVOK_WATCH_PROD || 'https://ignatiusphoenix-7u20.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task448_ravok_fallback_watch.json';
const TIMEOUT_MS = 95000;

// Fixed matrix — tmdb ids VERIFIED this session/last (never guessed):
// AoT S1E1, OP S1E1 (relative numbering) and OP S21E1105 (absolute, the
// Task-447 season-drift case).
const MATRIX = [
  { id: 'tmdb:1429:1:1', label: 'AoT S1E1' },
  { id: 'tmdb:37854:1:1', label: 'OP S1E1' },
  { id: 'tmdb:37854:21:1105', label: 'OP S21E1105' },
];

function classify(rows) {
  let ravok = 0, megaplay = 0;
  for (const r of rows || []) {
    const u = String(r?.url?.href || r?.url || '');
    const t = String(r?.meta?.title || r?.title || '');
    if (u.includes('ravok.buzz') || t.includes('[AnimeSalt]')) ravok += 1;
    else if (u.includes('megaplay.buzz') || /\(AnimeSalt (Sub|Dub)\)/.test(t)) megaplay += 1;
  }
  if (ravok > 0) return { verdict: 'primary', ravok, megaplay };
  if (megaplay > 0) return { verdict: 'fallback', ravok, megaplay };
  return { verdict: 'zero', ravok, megaplay };
}

async function probe(id) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${PROD}/debug/source/animesalt?type=series&id=${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const ms = Date.now() - t0;
    if (!res.ok) return { verdict: 'error', ravok: 0, megaplay: 0, ms, http: res.status };
    const j = await res.json().catch(() => null);
    const c = classify(j?.results);
    return { ...c, ms };
  } catch (e) {
    return { verdict: 'error', ravok: 0, megaplay: 0, ms: Date.now() - t0, err: String(e?.message || e).slice(0, 60) };
  }
}

const state = fs.existsSync(OUT)
  ? JSON.parse(fs.readFileSync(OUT, 'utf8'))
  : { cycles: [], stats: { cycles: 0, probes: 0, primary: 0, fallback: 0, zero: 0, error: 0 } };

const at = new Date().toISOString();
const results = [];
for (const m of MATRIX) {
  const r = await probe(m.id);
  results.push({ id: m.id, label: m.label, ...r });
  state.stats.probes += 1;
  state.stats[r.verdict] = (state.stats[r.verdict] || 0) + 1;
  console.log(`  ${m.label}: ${r.verdict} (ravok=${r.ravok} megaplay=${r.megaplay} ${r.ms}ms${r.http ? ` http=${r.http}` : ''}${r.err ? ` ${r.err}` : ''})`);
}

const cyc = { at, results };
state.cycles.push(cyc);
if (state.cycles.length > 500) state.cycles = state.cycles.slice(-500); // bounded ledger
state.stats.cycles = state.cycles.length;
const fb = state.stats.probes ? (state.stats.fallback / state.stats.probes * 100).toFixed(1) : '0.0';
const zo = state.stats.probes ? (state.stats.zero / state.stats.probes * 100).toFixed(1) : '0.0';
state.stats.fallbackRatePct = Number(fb);
state.stats.zeroRatePct = Number(zo);

fs.writeFileSync(OUT, JSON.stringify(state, null, 2));
console.log(`cycle done — fallback fire rate ${fb}% (this run: ${results.filter(r => r.verdict === 'fallback').length}/${results.length}), zero rate ${zo}%`);
