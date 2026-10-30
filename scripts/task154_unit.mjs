#!/usr/bin/env node
// Task 154 — QUALITY-FIRST POOL CONTRACT guard.
//
// User requirement (this task): "Always prioritize 2160p in the pool for all
// the sources that support 2160p; sources without 4K start from 1080p down to
// 480p — always the highest first, for every source."
//
// The contract lives in THREE exported pure comparators in
// src/utils/StreamResolver.js (qualityCompare / providerOrderCompare /
// sizeCompare) — the exact code resolve() sorts the shipped pool with. This
// suite pins:
//   1. tier ladder 2160 > 1440 > 1080 > 720 > 480 > 360 > unknown
//   2. bytes desc + priority desc inside a tier
//   3. errors first (build loop skips), external cards last
//   4. provider_order NEVER outranks the height tier; ranked lead unranked
//      providers inside a tier
//   5. Sort=Size keeps the height tier; known sizes lead unknown
//   6. FULL-POOL invariant on a shuffled multi-source pool: global sequence
//      non-increasing AND every source's own subsequence non-increasing
//      (= the user's sentence, verified on prod in this task via
//      task154b_pool_dump: Inception 137 cards + Toy Story 5 129 cards, 0
//      violations).
// Regressing any of these must fail the battery BEFORE deploy.
import {
  qualityCompare, providerOrderCompare, sizeCompare,
  qualityHeightOf, qualityBytesOf,
} from '../src/utils/StreamResolver.js';

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? ' — ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

const card = (sourceId, height, bytes = 0, priority = 0, extra = {}) => ({
  meta: { sourceId, height, bytes, priority, ...extra },
  url: new URL(`https://cdn.example/${sourceId}-${height}-${Math.random().toString(36).slice(2)}.mkv`),
  ...extra.__top,
});
const errCard = (sourceId) => ({ error: new Error('boom'), meta: { sourceId } });
const extCard = (sourceId) => ({ isExternal: true, meta: { sourceId, height: 0 } });

// ── 1. tier ladder ───────────────────────────────────────────────────────────
{
  const ladder = [
    card('a', 2160), card('a', 1440), card('a', 1080), card('a', 720),
    card('a', 480), card('a', 360), card('a', 0), card('a', undefined),
  ];
  ladder.forEach((x, i) => {
    // strict-descent asserted only between KNOWN tiers; the final pair
    // (0 vs undefined) is the unknown==unknown tie asserted separately below.
    if (i + 1 < ladder.length - 1) {
      ok(`ladder ${JSON.stringify(ladder[i].meta.height)} > ${JSON.stringify(ladder[i + 1].meta.height)}`,
        qualityCompare(ladder[i], ladder[i + 1]) < 0);
    }
  });
  ok('ladder: unknown(0) vs undefined-height tie → 0 (stable)',
    qualityCompare(card('a', 0), card('a', undefined)) === 0);
  ok('ladder string-height coerced (no NaN break)',
    qualityCompare(card('a', '2160'), card('a', 1080)) < 0
    && qualityHeightOf({ meta: { height: '720' } }) === 720);
}

// ── 2. bytes + priority inside a tier ────────────────────────────────────────
{
  const big = card('a', 1080, 8e9), small = card('a', 1080, 2e9);
  ok('bytes desc inside tier', qualityCompare(big, small) < 0);
  const hi = card('a', 720, 0, 10), lo = card('a', 720, 0, 1);
  ok('priority desc tiebreak', qualityCompare(hi, lo) < 0);
  ok('equal (height,bytes,priority) → 0 (stable order preserved)',
    qualityCompare(card('a', 720, 100, 5), card('b', 720, 100, 5)) === 0);
  ok('qualityBytesOf numeric coercion', qualityBytesOf({ meta: { bytes: '512' } }) === 512);
}

// ── 3. errors first, external last ──────────────────────────────────────────
{
  const fourK = card('a', 2160), broken = errCard('b'), external = extCard('c');
  ok('error sorts before any real card', qualityCompare(broken, fourK) < 0);
  ok('external sorts after any real card', qualityCompare(fourK, external) < 0);
  ok('external stays above nothing (last real position)',
    qualityCompare(external, errCard('d')) > 0);
}

// ── 4. provider order never outranks the tier ────────────────────────────────
{
  const orderRank = new Map([['first-provider', 0], ['second-provider', 1]]);
  const cmp = providerOrderCompare(orderRank);
  const p1080 = card('first-provider', 1080), q4K = card('second-provider', 2160);
  ok('provider rank cannot lift 1080p over another provider 4K', cmp(p1080, q4K) > 0);
  ok('ranked provider leads unranked inside same tier',
    cmp(card('first-provider', 1080), card('mystery', 1080)) < 0);
  ok('unranked-after-ranked is total (unranked vs unranked → priority)',
    cmp(card('x', 720, 0, 9), card('y', 720, 0, 1)) < 0);
  ok('error head preserved in provider re-rank',
    cmp(errCard('e'), card('first-provider', 2160)) < 0);
}

// ── 5. Sort=Size keeps the tier ──────────────────────────────────────────────
{
  const big1080 = card('a', 1080, 9e9), small4K = card('a', 2160, 1e9);
  ok('size mode cannot lift a big 1080p over 4K', sizeCompare(big1080, small4K) > 0);
  ok('size mode: bytes desc inside tier',
    sizeCompare(card('a', 720, 5e9), card('a', 720, 1e9)) < 0);
  ok('size mode: known size leads unknown',
    sizeCompare(card('a', 720, 1e9), card('a', 720, 0)) < 0);
  ok('size mode: external last / error first hold',
    sizeCompare(card('a', 2160), extCard('e')) < 0 && sizeCompare(errCard('e'), card('a', 2160)) < 0);
}

// ── 6. FULL-POOL invariant (the user's sentence, simulated) ──────────────────
{
  // Sources: 4K-capable (2160/1080/720), 1080-only (1080/720/480),
  // 480-only (480), unknown-height HLS embedder, one error, one external.
  const mk = (n, hs, pri = 5) => hs.map((h, i) => card(n, h, (hs.length - i) * 1e9, pri));
  const pool = [
    ...mk('1080only', [1080, 1080, 720, 480]),
    ...mk('unknownHls', [0, 0]),
    errCard('broken'),
    ...mk('fourKcapable', [2160, 2160, 1080, 720]),
    extCard('legacyext'),
    ...mk('480only', [480, 480]),
    ...mk('other4K', [2160, 1080]),
    ...mk('1440src', [1440, 720]),
  ];
  // deterministic shuffle
  let seed = 154;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const sorted = [...pool].sort(qualityCompare);

  // errors first (they are skipped by the build loop, position irrelevant)
  ok('full pool: error head', sorted[0] === pool.find(p => p.error));
  const real = sorted.filter(r => !r.error);
  ok('full pool: external at the very end', real[real.length - 1].isExternal);

  const heights = real.filter(r => !r.isExternal).map(r => qualityHeightOf(r));
  let globalBad = -1;
  for (let i = 1; i < heights.length; i++) if (heights[i] > heights[i - 1]) { globalBad = i; break; }
  ok('full pool: GLOBAL height ladder non-increasing', globalBad === -1,
    globalBad === -1 ? `(${heights.length} cards)` : `at #${globalBad}: ${heights.slice(globalBad - 1, globalBad + 2)}`);

  // per-source best-first: each source's subsequence non-increasing
  const perSrc = new Map();
  for (const r of real.filter(x => !x.isExternal)) {
    const sid = r.meta.sourceId;
    if (!perSrc.has(sid)) perSrc.set(sid, []);
    perSrc.get(sid).push(qualityHeightOf(r));
  }
  const offenders = [...perSrc.entries()]
    .filter(([, seq]) => seq.some((h, i) => i > 0 && h > seq[i - 1]));
  ok('full pool: EVERY source leads with its highest quality', offenders.length === 0,
    offenders.map(([s]) => s).join(',') || `${perSrc.size} sources checked`);
  ok('full pool: 4K-capable sources lead the pool with their 4K',
    qualityHeightOf(real[0]) === 2160);
}

console.log(`\ntask154_unit: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
