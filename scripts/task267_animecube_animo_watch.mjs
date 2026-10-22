#!/usr/bin/env node
// Task 267: LONG background recovery watch for animecube + animo (user ask:
// "arm a longer background watch on animecube/animo?").
//
// Task 265 classified both as zeros: animecube = upstream cooldown fast-zero
// (@84ms), animo = soft-block class. Task 266's one-shots re-checked them
// once; this watch keeps BOTH under multi-title ladders for a long window so
// a mid-window recovery (cooldown expiry / soft-block lift) is caught and
// recorded with the exact round that delivered it.
//
// Modes:
//   node scripts/task267_animecube_animo_watch.mjs once        → single round, exit 0/1
//   node scripts/task267_animecube_animo_watch.mjs watch N     → N rounds, 15-min gaps
//                                                                (default 48 ≈ 12h),
//                                                                stops early when BOTH recover.
// State: scripts/task267_animecube_animo_watch.json (bounded history + firstRecoveryAt).
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const P = process.env.PROD || 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task267_animecube_animo_watch.json';
const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

async function probe(src, type, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${P}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(120_000) });
    const j = await r.json();
    return { src, id, count: j.count ?? -1, ms: Date.now() - t0, error: j.error || null, logged: (j.logs || []).slice(-2) };
  } catch (e) {
    return { src, id, count: -1, ms: Date.now() - t0, error: e?.message || String(e) };
  }
}

// Multi-title ladders (Task 262 lesson: never judge a source on one title).
const LADDER = {
  animecube: [
    { type: 'series', id: 'tt0388629:1:1' },  // One Piece S1E1 (the Task 265 cooldown title)
    { type: 'series', id: 'tt0903747:1:1' },  // Breaking Bad S1E1 (shape cross-check)
    { type: 'movie', id: 'tt1375666' },       // Inception (movie shape probe)
  ],
  animo: [
    { type: 'series', id: 'tt2560140:1:1' },  // Frieren S1E1 (delivered 8 cards on 2026-09-30)
    { type: 'series', id: 'tt0388629:1:1' },  // One Piece S1E1
  ],
};

const history = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { rounds: [], firstRecoveryAt: null, bothRecoveredAt: null };

async function round() {
  const results = [];
  for (const [src, ids] of Object.entries(LADDER)) {
    for (const { type, id } of ids) {
      const r = await probe(src, type, id);
      results.push(r);
      log(`${src} ${id}: count=${r.count} in ${r.ms}ms ${r.error ? `error=${r.error}` : ''}`);
    }
  }
  const best = (src) => Math.max(...results.filter(r => r.src === src).map(r => r.count));
  const animecubeBest = best('animecube');
  const animoBest = best('animo');
  const verdict = {
    at: new Date().toISOString(),
    animecube: animecubeBest > 0 ? 'RECOVERED' : 'still-zero (cooldown fast-zero class)',
    animo: animoBest > 0 ? 'RECOVERED' : 'still-zero (soft-block class)',
    animecubeBest, animoBest,
    results,
  };
  if ((animecubeBest > 0 || animoBest > 0) && !history.firstRecoveryAt) history.firstRecoveryAt = verdict.at;
  if (animecubeBest > 0 && animoBest > 0 && !history.bothRecoveredAt) history.bothRecoveredAt = verdict.at;
  history.rounds.push(verdict);
  while (history.rounds.length > 200) history.rounds.shift();
  writeFileSync(OUT, JSON.stringify(history, null, 2));
  return { animecubeBest, animoBest, verdict };
}

const mode = process.argv[2] || 'once';
if (mode === 'once') {
  const { animecubeBest, animoBest } = await round();
  log(`verdict: animecube=${animecubeBest} animo=${animoBest}`);
  process.exit(animecubeBest > 0 && animoBest > 0 ? 0 : 1);
} else if (mode === 'watch') {
  const cycles = parseInt(process.argv[3] || '48', 10);
  const gapMin = parseInt(process.env.WATCH_GAP_MIN || '15', 10);
  log(`armed: ${cycles} rounds × ${gapMin}min ≈ ${(cycles * gapMin / 60).toFixed(1)}h (stops early when BOTH recover)`);
  for (let i = 0; i < cycles; i++) {
    const { animecubeBest, animoBest } = await round();
    log(`round ${i + 1}/${cycles}: animecube=${animecubeBest} animo=${animoBest}`);
    if (animecubeBest > 0 && animoBest > 0) { log('BOTH sources recovered — watch stops'); break; }
    if (i < cycles - 1) await new Promise(r => setTimeout(r, gapMin * 60 * 1000));
  }
  log('watch ended — state in ' + OUT);
} else {
  console.error('unknown mode (once|watch N)'); process.exit(2);
}
