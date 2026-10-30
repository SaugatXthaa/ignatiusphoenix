#!/usr/bin/env node
// Task 266: cineby/nxsha recovery watch + classified-zero deep-dive.
// Probes the two watched sources on PROD via /debug/source (the honest
// per-source path), records verdicts to scripts/task266_zero_watch.json
// (bounded history), and deep-dives every classified zero with a full
// ladder sweep (alt titles, movie+series shapes) before calling it weather.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const P = process.env.PROD || 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = '/home/z/my-project/phoenix-analysis/scripts/task266_zero_watch.json';
const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);

async function probe(src, type, id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${P}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(120_000) });
    const j = await r.json();
    return { src, id, count: j.count ?? -1, ms: Date.now() - t0, error: j.error || null, logged: (j.logs || []).slice(-3) };
  } catch (e) {
    return { src, id, count: -1, ms: Date.now() - t0, error: e?.message || String(e) };
  }
}

// Deep-dive ladder: several titles/shapes per source so a single-title
// upstream outage can't be misread as source death (the Task 262 lesson).
const LADDER = {
  cineby: [
    { type: 'movie', id: 'tt1375666' },   // Inception
    { type: 'movie', id: 'tt15239678' },  // Dune Part Two (Task 265 rescue title)
    { type: 'movie', id: 'tt0111161' },   // Shawshank
    { type: 'series', id: 'tt0903747:1:1' }, // Breaking Bad S1E1
  ],
  nxsha: [
    { type: 'movie', id: 'tt1375666' },
    { type: 'movie', id: 'tt0111161' },
    { type: 'series', id: 'tt0903747:1:1' },
  ],
};

// Also re-check the other Task-265 classified zeros once for the deep-dive record.
const ONESHOT = [
  { src: 'animecube', type: 'series', id: 'tt0388629:1:1' },   // One Piece S1E1 (cooldown class)
  { src: 'animo', type: 'series', id: 'tt2560140:1:1' },       // documented soft-block
  { src: 'acermovies', type: 'movie', id: 'tt1375666' },       // upstream-empty watch
  { src: 'persianstremio', type: 'movie', id: 'tt1375666' },   // vercel no-streams watch
];

const history = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : { rounds: [], firstRecoveryAt: null };

async function round() {
  const results = [];
  for (const [src, ids] of Object.entries(LADDER)) {
    for (const { type, id } of ids) {
      const r = await probe(src, type, id);
      results.push(r);
      log(`${src} ${id}: count=${r.count} in ${r.ms}ms ${r.error ? `error=${r.error}` : ''}`);
    }
  }
  const cinebyBest = Math.max(...results.filter(r => r.src === 'cineby').map(r => r.count));
  const nxshaBest = Math.max(...results.filter(r => r.src === 'nxsha').map(r => r.count));
  const verdict = {
    at: new Date().toISOString(),
    cineby: cinebyBest > 0 ? 'RECOVERED' : 'still-zero (filmu egress weather class)',
    nxsha: nxshaBest > 0 ? 'RECOVERED' : 'still-zero (edge-gated 503/403 class)',
    cinebyBest, nxshaBest,
    results,
  };
  if ((cinebyBest > 0 || nxshaBest > 0) && !history.firstRecoveryAt) history.firstRecoveryAt = verdict.at;
  history.rounds.push(verdict);
  if (history.rounds.length > 100) history.rounds.shift();

  // One-shot deep-dive of the other classified zeros on the FIRST round only.
  if (!history.oneshot) {
    const ones = [];
    for (const { src, type, id } of ONESHOT) {
      const r = await probe(src, type, id);
      ones.push(r);
      log(`deep-dive ${src} ${id}: count=${r.count} ${r.error ? `error=${r.error}` : ''}`);
    }
    history.oneshot = { at: verdict.at, results: ones };
  }
  writeFileSync(OUT, JSON.stringify(history, null, 2));
  return verdict;
}

const mode = process.argv[2] || 'once';
if (mode === 'once') {
  const v = await round();
  log(`verdict: cineby=${v.cineby} | nxsha=${v.nxsha}`);
} else if (mode === 'watch') {
  const cycles = parseInt(process.argv[3] || '24', 10);
  for (let i = 0; i < cycles; i++) {
    const v = await round();
    log(`round ${i + 1}/${cycles}: cineby=${v.cinebyBest} nxsha=${v.nxshaBest}`);
    if (v.cinebyBest > 0 || v.nxshaBest > 0) { log('recovery detected — watch stops'); break; }
    if (i < cycles - 1) await new Promise(r => setTimeout(r, 10 * 60 * 1000)); // 10-min gaps
  }
}
