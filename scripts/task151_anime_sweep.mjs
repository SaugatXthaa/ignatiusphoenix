#!/usr/bin/env node
// Task 151 — anime-source sweep (user: "check and fix other all animes
// sources same like animo source you fixed"). The Animo fix class was:
// slow multi-batch mint overrunning the resolver's 35s race → aggregate 0
// while the chains themselves were fine. Sweep probes every anime-tagged
// source on PROD (device perspective) with Frieren S1E1 (Cinemeta-verified
// tt22248376) and classifies:
//   OK        count>0  and duration < SLOW_MS   (healthy)
//   SLOW-RISK count>0  and duration >= SLOW_MS  (pre-fix-Animo overrun class)
//   ZERO      count=0                           (needs isolated re-probe)
//   TIMEOUT   debug probe hit its 35s cap
// Pacing: concurrency 2 + 4s stagger — Render free tier false-zeros under
// parallel load (documented in Task 143 audit), so no aggressive fan-out.
// Usage: node scripts/task151_anime_sweep.mjs [srcId ...]   (default: all 42)

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const SLOW_MS = 25_000; // overrun-risk line (resolver cap 35s, mint 20s)
const FRIEREN = 'tt22248376:1:1';

const ALL = [
  'moviebox', 'cinewave', 'necro', 'vidlink2', 'animeflix', 'acermovies',
  'streamxtv', 'anikoto', 'anikage', 'animo', 'anibd', '2dhive', 'anidoor',
  'pantyflix', 'animegg', 'hianime', 'animekai', 'cineby', 'anikototv',
  'animesdigital', 'itachi', 'imdbplay', 'hindmovie', 'rivestream', 'reanime',
  'desiflix', 'anichan', 'animesuge', 'animotvslash', 'framextv',
  'cinejoyaio', 'nikastream', 'cinebyrocks', 'stellar', 'moviesdrivev2',
  'vegamovies2', 'allwish', 'atlantic', 'movielinkbd', 'castle', 'nxsha',
  'anisnatch',
];

const targets = process.argv[2] ? process.argv.slice(2) : ALL;
console.log(`Sweep ${targets.length} anime sources → ${PROD} | Frieren ${FRIEREN} | SLOW line ${SLOW_MS / 1000}s\n`);

async function probe(id) {
  const t0 = Date.now();
  try {
    const res = await fetch(
      `${PROD}/debug/source/${encodeURIComponent(id)}?type=series&id=${FRIEREN}`,
      { signal: AbortSignal.timeout(45_000) },
    );
    if (!res.ok) return { id, verdict: `HTTP_${res.status}`, count: 0, durationMs: Date.now() - t0 };
    const j = await res.json();
    const verdict = j.timedOut ? 'TIMEOUT' : j.count === 0 ? 'ZERO' : j.durationMs >= SLOW_MS ? 'SLOW-RISK' : 'OK';
    return { id, verdict, count: j.count, durationMs: j.durationMs };
  } catch (e) {
    return { id, verdict: `FETCH_${e.name || 'ERR'}`, count: 0, durationMs: Date.now() - t0 };
  }
}

const results = [];
const queue = [...targets];
let done = 0;

async function lane(laneNo) {
  while (queue.length) {
    const id = queue.shift();
    if (id === undefined) break;
    const r = await probe(id);
    results.push(r);
    done++;
    const icon = r.verdict === 'OK' ? '✓' : r.verdict === 'SLOW-RISK' ? '⏱' : '✗';
    console.log(`[${String(done).padStart(2)}/${targets.length}] ${icon} ${r.verdict.padEnd(10)} ${r.id.padEnd(15)} count=${String(r.count).padStart(3)} ${(r.durationMs / 1000).toFixed(1)}s`);
    await new Promise((r) => setTimeout(r, 4_000)); // stagger
  }
}

await Promise.all([lane(1), lane(2)]);

const by = {};
for (const r of results) (by[r.verdict] ||= []).push(r.id);
console.log(`\n──── SUMMARY ────`);
for (const k of Object.keys(by).sort()) console.log(`${k.padEnd(10)} ${by[k].length}: ${by[k].join(', ')}`);
const bad = results.filter((r) => r.verdict !== 'OK');
if (bad.length) {
  console.log(`\nRE-PROBE ISOLATED (single, spaced) before any verdict — contention rule:`);
  for (const b of bad) console.log(`  node scripts/task151_anime_sweep.mjs ${b.id}`);
}
