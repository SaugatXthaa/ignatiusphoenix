#!/usr/bin/env node
// Task 495 — AnimeGG gate watcher (one cycle). Owner law: "keep monitoring
// AnimeGG (it activates automatically if AniList unblocks Render)". The lane
// is SHIPPED and fail-open (auto-activates when the AniList gate opens); this
// script records the gate verdict +, on the FIRST reachable flip, re-verifies
// the AnimeGG cards end-to-end and says so loudly. Ledger bounded at 500
// cycles (the task448 ravok-watcher law). Cron-driven; safe to run by hand.
//   node scripts/task495_anilist_watch.mjs
import fs from 'fs';

const BASE = process.env.PHX_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const LEDGER = new URL('./anilist_gate_ledger.jsonl', import.meta.url).pathname;

async function j(url, timeout = 30000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return { status: r.status, body: await r.json().catch(() => null) };
}

const cycle = { at: new Date().toISOString() };
try {
  const g = await j(`${BASE}/debug/anilist-gate`);
  cycle.gate = g.body;
} catch (e) { cycle.gate = { error: String(e).slice(0, 100) }; }

cycle.verdict = cycle.gate?.reachable === true
  ? (cycle.gate?.candidates > 0 ? 'REACHABLE' : 'REACHABLE_EMPTY')
  : 'BLOCKED';

// On the flip → verify the AnimeGG lane actually delivers now.
if (cycle.verdict === 'REACHABLE') {
  try {
    const d = await j(`${BASE}/debug/source/atlantic?type=series&id=tmdb:209867:1:1&wait=14000`, 60000);
    const logs = JSON.stringify(d.body?.logs || []);
    cycle.animegg = {
      count: d.body?.count ?? null,
      bridgedLogs: (logs.match(/\[Atlantic\] anilist[^\"]*/g) || []).slice(0, 3),
      animeggCards: /animegg/.test(logs) ? 'mentioned' : 'none',
    };
    console.log(`*** ANILIST GATE OPEN — AnimeGG lane verify: count=${cycle.animegg.count} ***`);
    console.log('*** ACTION: re-check AnimeGG cards in a real /stream round + update worklog Task 495 addendum ***');
  } catch (e) { cycle.animegg = { error: String(e).slice(0, 100) }; }
}

// Ledger append (bounded)
let prev = null;
try {
  let lines = [];
  try { lines = fs.readFileSync(LEDGER, 'utf8').trim().split('\n').filter(Boolean); } catch { }
  if (lines.length) { try { prev = JSON.parse(lines[lines.length - 1]); } catch { prev = null; } }
  lines.push(JSON.stringify(cycle));
  if (lines.length > 500) lines = lines.slice(-500);
  fs.writeFileSync(LEDGER, lines.join('\n') + '\n');
} catch { }

if (prev && prev.verdict !== cycle.verdict) {
  console.log(`*** VERDICT FLIP: ${prev.verdict} → ${cycle.verdict} at ${cycle.at} ***`);
}
console.log(`[${cycle.at}] gate=${cycle.verdict} reachable=${cycle.gate?.reachable} status=${cycle.gate?.status ?? '-'} ms=${cycle.gate?.ms ?? '-'}`);
