#!/usr/bin/env node
// Task 150 — unit contract for the deadline-bounded mint helper (mintBatches)
// added to Animo.js and AniKage.js. Root cause it fixes: the resolver races
// every source at 35s and DISCARDS partial results on timeout; the previous
// all-batches-then-return mint overran that cap when upstream latency crept
// (animo 5.8s → 29.6s measured) → 0 cards shipped in every /stream aggregate
// while /debug/source/animo still showed 8 on the same prod egress.
//
// Contract:
//   c1  fast mint completes every chain, well under the deadline
//   c2  slow mint returns the COMPLETED PREFIX (never hangs to full runtime)
//   c3  first batch always runs even when the deadline is already expired
//   c4  a hung FIRST batch is raced out — returns [] instead of stalling
//       (Task 151b: bounded by the 25s batch-1 completion window, not the
//       old 5s grace — the window exists so contention-slowed batch-1
//       chains SHIP in-round instead of empty-locking the cache ladder)
//   c5  null/falsy chain results flow through (downstream filters them)
//   c6  both sources export identical helper semantics + their classes
import * as AnimoMod from '/home/z/my-project/phoenix-analysis/src/source/Animo.js';
import * as AniKageMod from '/home/z/my-project/phoenix-analysis/src/source/AniKage.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function suite(label, mintBatches) {
  console.log(`── ${label} ──`);

  // c1: 6 chains @10ms, deadline 1000ms from t0 → all 6 ship fast
  {
    const t0 = Date.now();
    const out = await mintBatches([1, 2, 3, 4, 5, 6], async (n) => { await sleep(10); return `v${n}`; }, t0, 1000);
    ok('c1 fast mint ships all chains', out.length === 6 && out.join(',') === 'v1,v2,v3,v4,v5,v6', `len=${out.length} in ${Date.now() - t0}ms`);
  }

  // c2: 6 chains @150ms, deadline 400ms → batches 1-2 complete (4), batch 3 raced out
  {
    const t0 = Date.now();
    const out = await mintBatches([1, 2, 3, 4, 5, 6], async (n) => { await sleep(150); return `v${n}`; }, t0, 400);
    const dt = Date.now() - t0;
    ok('c2 slow mint ships completed prefix', out.length === 4 && out.join(',') === 'v1,v2,v3,v4', `len=${out.length} @${dt}ms`);
    ok('c2 prefix beats full runtime', dt < 800, `${dt}ms << 900ms all-batch time`);
  }

  // c3: already-expired deadline still runs the first batch (grace floor)
  {
    const t0 = Date.now() - 99_999;
    const out = await mintBatches([1, 2, 3, 4], async (n) => { await sleep(5); return `v${n}`; }, t0, 1000);
    ok('c3 first batch runs even expired', out.length === 2 && out.join(',') === 'v1,v2', `len=${out.length}`);
  }

  // c3b: grace floor — remaining≈0 at entry, chains @80ms still complete batch 1
  {
    const t0 = Date.now();
    const out = await mintBatches([1, 2, 3, 4], async (n) => { await sleep(80); return `v${n}`; }, t0 - 9_990, 10);
    const dt = Date.now() - t0;
    ok('c3b grace floor completes batch 1', out.length === 2 && out.join(',') === 'v1,v2' && dt < 4500, `len=${out.length} @${dt}ms`);
  }

  // c4: hung first chain → bounded by the batch-1 completion window (25s,
  // Task 151b), returns [] — never stalls unboundedly
  {
    const t0 = Date.now();
    const out = await mintBatches([1, 2], async () => { await sleep(30_000); return 'x'; }, t0, 250);
    const dt = Date.now() - t0;
    ok('c4 hung first batch window-bounded', out.length === 0 && dt >= 24_000 && dt < 27_000, `len=${out.length} @${dt}ms`);
  }

  // c5: falsy chain results flow through untouched
  {
    const t0 = Date.now();
    const out = await mintBatches([1, 2, 3, 4], async (n) => (n % 2 === 0 ? null : `v${n}`), t0, 1000);
    ok('c5 null results flow through', out.length === 4 && out[0] === 'v1' && out[1] === null && out[2] === 'v3' && out[3] === null);
  }

  // c7: pace-2 preserved — 4 chains @80ms complete in ~2 batch waves (~160ms), not 4 serial (~320ms)
  {
    const t0 = Date.now();
    await mintBatches([1, 2, 3, 4], async (n) => { await sleep(80); return n; }, t0, 5000);
    const dt = Date.now() - t0;
    ok('c7 batches of 2 pacing kept', dt >= 150 && dt < 280, `${dt}ms (2 waves ≈ 160ms, 4 serial ≈ 320ms)`);
  }
}

await suite('Animo.mintBatches', AnimoMod.mintBatches);
await suite('AniKage.mintBatches', AniKageMod.mintBatches);
ok('c6 classes still exported', typeof AnimoMod.Animo === 'function' && typeof AniKageMod.AniKage === 'function');

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
