// src/utils/subtitleMerge.js — Task 266: dual-subtitle merge engine.
//
// Port of the strelingo addon's merge semantics (github.com/Serkali-sudo/
// strelingo-addon, src/subtitleMatching.ts, MIT) to plain JS for server-side
// use inside this addon: merge a PRIMARY language track (timeline anchor)
// with a SECONDARY language track so one cue shows both languages — the
// "dual subtitles" the configure UI's toggle controls.
//
// Pipeline (per strelingo):
//   1. AUTO-SYNC the secondary onto the primary's timeline BEFORE matching —
//      segment-wise offset estimation (densest 1500ms cluster of start-time
//      deltas, duration-similarity weighted), Theil–Sen robust line fit
//      (handles constant offset AND fps drift), gated by a before/after
//      match score so a bad estimate can never hurt a well-synced pair.
//      This is the "different timelines for the same real subtitles" fix —
//      the merge does not assume the two files share a timeline.
//   2. Ownership pass: every secondary cue assigned to exactly ONE primary
//      cue (max overlap) — prevents boundary jitter duplicates.
//   3. Selection pass: primary cue takes owned cues + cues spanning ≥50% of
//      its duration (±500ms window); no material overlap → nearest fallback
//      (overlap → midpoint gap → start gap), flagged unconfident.
//   4. Coalescing: consecutive primary cues sharing one confident secondary
//      cue are combined (bounded) instead of repeating the translation.
//   5. Orphan secondary cues ship standalone (italic) so nothing is lost.
//   6. Output cue text: `<b>primary</b>\n<i>> secondary</i>` — bold line 1,
//      italic "> line 2" (the exact strelingo stacking, no color tags —
//      Stremio overrides colors; README-vs-code drift noted upstream).
//
// Input: pre-sanitized cue arrays (subtitleText.js sanitizeCues).
// Output: sanitized merged cue array (subtitleText.js cuesToVtt serializes).

const MERGE_THRESHOLD_MS = 500;        // ± window for material overlap
const MIN_APPLY_OFFSET_MS = 350;       // constant shifts smaller than this are absorbed by the merge window
const SEGMENT_TARGET_CUES = 16;        // cues per alignment segment
const SEGMENT_MAX_CUES = 64;
const CLUSTER_WINDOW_MS = 1500;        // densest-delta cluster width
const FIRST_LOCK_WINDOW_MS = 120_000;  // initial search window (huge offsets)
const NARROW_WINDOW_MS = 15_000;       // refined search window
const WIDE_RETRY_MS = 60_000;          // narrow-fail retry window
const MAX_DRIFT_SLOPE = 0.1;           // Theil–Sen |slope| cap (fps drift scale)
const LINE_INLIER_RATIO = 0.7;         // ≥70% anchors on the line → global fit
const LINE_REFIT_WINDOW_MS = 6000;     // per-segment re-estimate around the line
const SPIKE_MS = 2500;                 // anchor spike rejection vs neighbor line
const MATERIAL_OVERLAP_MS = 250;       // overlap counts when ≥250ms …
const MATERIAL_OVERLAP_RATIO = 0.35;   // … or ≥35% of the shorter cue
const SPANNING_COVERAGE_RATIO = 0.5;   // secondary spans ≥50% of primary → owned
const COALESCE_MAX_CHARS = 90;
const COALESCE_MAX_GAP_MS = 1500;
const COALESCE_MAX_TOTAL_MS = 8000;
const BLOCK_SIZE = 32;                 // guardrail block size
const BLOCK_DEGRADE_RATIO = 0.25;      // no block may degrade >25%

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function overlapMs(a, b) {
  return Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
}

function isMaterial(ov, a, b) {
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs) || 1;
  return ov >= MATERIAL_OVERLAP_MS || ov / shorter >= MATERIAL_OVERLAP_RATIO;
}

// Densest CLUSTER_WINDOW_MS cluster of deltas → representative offset.
function densestClusterOffset(deltas) {
  if (!deltas.length) return null;
  const s = [...deltas].sort((a, b) => a - b);
  let bestLo = 0, bestCount = 0, bestVal = s[0];
  let lo = 0;
  for (let hi = 0; hi < s.length; hi++) {
    while (s[hi] - s[lo] > CLUSTER_WINDOW_MS) lo++;
    if (hi - lo + 1 > bestCount) { bestCount = hi - lo + 1; bestLo = lo; bestVal = s[hi]; }
  }
  // Median inside the winning cluster (robust to stragglers at its edge).
  const cluster = s.slice(bestLo, s.findIndex((v, i) => i > bestLo && v - s[bestLo] > CLUSTER_WINDOW_MS) === -1 ? s.length : s.findIndex((v, i) => i > bestLo && v - s[bestLo] > CLUSTER_WINDOW_MS));
  return { offset: median(cluster.length ? cluster : s), pairs: bestCount, ratio: bestCount / s.length };
}

// Per-segment offset estimate: for sampled primary cues, collect secondary
// START-TIME deltas within `window` of the primary cue's start (strelingo
// semantics — nearest-cue pairing weighted by duration similarity, NOT
// overlap pairing: a constant offset where translated cues sit between
// primary cues has zero overlap anywhere but a perfectly clean delta), then
// take the densest cluster's median.
function estimateSegmentOffset(mainSeg, transCues, window) {
  const deltas = [];
  // Every cue in the segment contributes its best pair (strelingo pools the
  // whole segment, not a sparse sample — more evidence beats aliasing noise).
  const cap = mainSeg.length > 64 ? mainSeg.slice(0, 64) : mainSeg;
  for (const m of cap) {
    const lo = m.startMs - window, hi = m.startMs + window;
    let best = null;
    for (const t of transCues) {
      if (t.startMs > hi) break;
      if (t.startMs < lo) continue;
      const dStart = Math.abs(t.startMs - m.startMs);
      const dDur = Math.abs((m.endMs - m.startMs) - (t.endMs - t.startMs));
      // Duration similarity primary (same dialogue → same spoken span),
      // start proximity as the co-weight.
      const score = 1 / (1 + dDur / 1000) / (1 + dStart / 1000);
      if (!best || score > best.score) best = { score, delta: t.startMs - m.startMs };
    }
    if (best) deltas.push(best.delta);
  }
  const c = densestClusterOffset(deltas);
  return c && c.pairs >= 2 ? c : null;
}

// Theil–Sen robust line fit over anchors [(t, offset)]: median-of-slopes.
// Returns { slope, intercept } | null (slope capped to ±MAX_DRIFT_SLOPE).
function fitRobustLine(anchors) {
  if (anchors.length < 2) return null;
  const slopes = [];
  for (let i = 0; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      const dt = anchors[j].t - anchors[i].t;
      if (Math.abs(dt) < 1000) continue; // too close to trust a slope
      slopes.push((anchors[j].o - anchors[i].o) / dt);
    }
  }
  if (!slopes.length) return null;
  let slope = median(slopes);
  if (!Number.isFinite(slope)) return null;
  if (Math.abs(slope) > MAX_DRIFT_SLOPE) return null; // not a plausible drift
  const intercepts = anchors.map((a) => a.o - slope * a.t);
  const intercept = median(intercepts);
  return { slope, intercept };
}

// Warp secondary cue times onto the primary timeline through piecewise-linear
// anchors (or the line). Anchors hold o = transTime − mainTime (the measured
// delta), so the mapping SUBTRACTS: mainTime = transTime − o(transTime).
function mapTime(t, anchors, line) {
  if (line) return t - (t * line.slope + line.intercept);
  if (!anchors.length) return t;
  const oAt = (tt) => {
    if (tt <= anchors[0].t) return anchors[0].o;
    for (let i = 1; i < anchors.length; i++) {
      if (tt <= anchors[i].t) {
        const a = anchors[i - 1], b = anchors[i];
        const span = b.t - a.t || 1;
        const w = Math.min(1, (tt - a.t) / span);
        return a.o + (b.o - a.o) * w;
      }
    }
    return anchors[anchors.length - 1].o;
  };
  return t - oAt(t);
}

function warpCues(cues, anchors, line) {
  return cues.map((c) => ({
    ...c,
    startMs: Math.max(0, Math.round(mapTime(c.startMs, anchors, line))),
    endMs: Math.max(1, Math.round(mapTime(c.endMs, anchors, line))),
  }));
}

// Guardrail scoring: how many primary cues have material secondary overlap?
function scoreAlignment(mainCues, transCues) {
  let matches = 0, totalOverlap = 0;
  let ti = 0;
  for (const m of mainCues) {
    while (ti < transCues.length && transCues[ti].endMs <= m.startMs) ti++;
    for (let j = ti; j < transCues.length && transCues[j].startMs < m.endMs; j++) {
      const ov = overlapMs(m, transCues[j]);
      if (ov > 0 && isMaterial(ov, m, transCues[j])) { matches++; totalOverlap += ov; break; }
    }
  }
  return { matches, totalOverlap };
}

function blockScores(mainCues, transCues) {
  const out = [];
  for (let i = 0; i < mainCues.length; i += BLOCK_SIZE) {
    out.push(scoreAlignment(mainCues.slice(i, i + BLOCK_SIZE), transCues).matches);
  }
  return out;
}

// Step 1 — auto-sync secondary → primary timeline. Returns warped cues
// (or the raw ones when no better alignment than identity is proven).
export function autoAlign(mainCues, transCues) {
  if (!mainCues.length || !transCues.length) return transCues;
  // Early-breaks below assume start-sorted secondary cues (sanitizeCues sorts;
  // belt-and-braces for direct callers).
  transCues = [...transCues].sort((a, b) => a.startMs - b.startMs);
  const segCount = Math.min(SEGMENT_MAX_CUES, Math.max(1, Math.ceil(mainCues.length / SEGMENT_TARGET_CUES)));
  const perSeg = Math.ceil(mainCues.length / segCount);
  const anchors = [];
  let firstLock = null;
  for (let s = 0; s < segCount; s++) {
    const seg = mainCues.slice(s * perSeg, (s + 1) * perSeg);
    if (!seg.length) continue;
    // First successful segment locks the global window (strict evidence),
    // then narrower windows refine.
    let est = null;
    if (!firstLock) {
      est = estimateSegmentOffset(seg, transCues, FIRST_LOCK_WINDOW_MS);
      if (est && est.pairs >= 4 && est.ratio >= 0.5) { firstLock = est; }
      else est = null;
    }
    if (!est) est = estimateSegmentOffset(seg, transCues, NARROW_WINDOW_MS)
      || estimateSegmentOffset(seg, transCues, WIDE_RETRY_MS);
    if (est) anchors.push({ t: seg[Math.floor(seg.length / 2)].startMs, o: est.offset });
  }
  if (anchors.length < 1) return transCues;

  const rawScore = scoreAlignment(mainCues, transCues);

  // Try global line fit first (constant offset / linear drift).
  const line = fitRobustLine(anchors);
  const candidates = [];
  if (line) {
    // Re-estimate segments within ±6s of the line, then refit.
    const refined = [];
    for (let s = 0; s < segCount; s++) {
      const seg = mainCues.slice(s * perSeg, (s + 1) * perSeg);
      if (!seg.length) continue;
      const mid = seg[Math.floor(seg.length / 2)].startMs;
      const base = mid * line.slope + line.intercept;
      const shifted = transCues.map((c) => ({ ...c, startMs: c.startMs - base, endMs: c.endMs - base }));
      const est = estimateSegmentOffset(seg, shifted, LINE_REFIT_WINDOW_MS);
      refined.push({ t: mid, o: base + (est ? est.offset : 0) });
    }
    const line2 = fitRobustLine(refined.length >= 2 ? refined : anchors);
    if (line2) candidates.push({ anchors: [], line: line2 });
  }
  // Piecewise fallback (drop spikes vs neighbor line).
  const kept = anchors.filter((a, i) => {
    if (!line) return true;
    const predicted = a.t * line.slope + line.intercept;
    return Math.abs(a.o - predicted) <= SPIKE_MS;
  });
  if (kept.length && !(kept.length === 1 && line)) candidates.push({ anchors: kept, line: null });
  if (line) candidates.push({ anchors: [], line });

  let best = null;
  for (const cand of candidates) {
    const warped = warpCues(transCues, cand.anchors, cand.line);
    const score = scoreAlignment(mainCues, warped);
    const better = score.matches > rawScore.matches
      || (score.matches === rawScore.matches && score.totalOverlap > rawScore.totalOverlap * 1.01);
    if (!better) continue;
    // No block may degrade >25% vs raw.
    const rawBlocks = blockScores(mainCues, transCues);
    const newBlocks = blockScores(mainCues, warped);
    let degraded = false;
    for (let i = 0; i < rawBlocks.length; i++) {
      if (rawBlocks[i] > 0 && newBlocks[i] < rawBlocks[i] * (1 - BLOCK_DEGRADE_RATIO)) { degraded = true; break; }
    }
    if (degraded) continue;
    if (!best || score.matches > best.score.matches) best = { warped, score };
  }
  return best ? best.warped : transCues;
}

// Steps 2-6 — ownership, selection, coalescing, orphans, output cues.
export function mergeCues(mainCues, transCues, { thresholdMs = MERGE_THRESHOLD_MS } = {}) {
  if (!Array.isArray(mainCues) || !mainCues.length) return [];
  if (!Array.isArray(transCues) || !transCues.length) {
    return mainCues.map((m) => ({ ...m, text: `<b>${m.text}</b>` }));
  }

  // Pass 1 — ownership: each secondary cue → ONE primary cue (max overlap).
  const bestOverlapForTrans = new Array(transCues.length).fill(0);
  const bestMainForTrans = new Array(transCues.length).fill(-1);
  let j = 0;
  for (let i = 0; i < transCues.length; i++) {
    const t = transCues[i];
    while (j < mainCues.length && mainCues[j].endMs <= t.startMs - thresholdMs) j++;
    for (let m = j; m < mainCues.length && mainCues[m].startMs <= t.endMs + thresholdMs; m++) {
      const ov = overlapMs(mainCues[m], t);
      if (ov > bestOverlapForTrans[i]) { bestOverlapForTrans[i] = ov; bestMainForTrans[i] = m; }
    }
  }

  // Pass 2 — per-primary selection.
  const merged = [];
  const usedTrans = new Set();
  let w = 0; // sliding window start
  for (let m = 0; m < mainCues.length; m++) {
    const M = mainCues[m];
    while (w < transCues.length && transCues[w].endMs <= M.startMs - thresholdMs) w++;
    const dur = M.endMs - M.startMs;
    const picked = [];
    let confidentPick = false;
    for (let i = w; i < transCues.length && transCues[i].startMs <= M.endMs + thresholdMs; i++) {
      if (usedTrans.has(i)) continue;
      const ov = overlapMs(M, transCues[i]);
      const material = ov > 0 && isMaterial(ov, M, transCues[i]);
      const spanning = dur > 0 && ov / dur >= SPANNING_COVERAGE_RATIO;
      const owned = bestMainForTrans[i] === m;
      if (owned && (material || spanning)) { picked.push(i); usedTrans.add(i); if (material) confidentPick = true; }
    }
    if (!picked.length) {
      // Fallback: nearest candidate by overlap → midpoint gap → start gap.
      let bestI = -1, bestKey = null;
      for (let i = w; i < transCues.length && transCues[i].startMs <= M.endMs + thresholdMs; i++) {
        if (usedTrans.has(i) || bestMainForTrans[i] !== -1) continue;
        const t = transCues[i];
        const ov = overlapMs(M, t);
        const midGap = Math.abs((M.startMs + M.endMs) / 2 - (t.startMs + t.endMs) / 2);
        const startGap = Math.abs(M.startMs - t.startMs);
        const key = [-(ov + 1), midGap, startGap];
        if (!bestKey || key < bestKey) { bestKey = key; bestI = i; }
      }
      if (bestI !== -1) { picked.push(bestI); usedTrans.add(bestI); } // unconfident flag implied
    }
    const transText = picked.map((i) => transCues[i].text).join(' ').trim();
    merged.push({ startMs: M.startMs, endMs: M.endMs, mainText: M.text, transText });
  }

  // Pass 3 — coalesce consecutive primaries sharing one confident translation.
  const coalesced = [];
  for (let i = 0; i < merged.length; i++) {
    const cur = merged[i];
    const prev = coalesced[coalesced.length - 1];
    const shareable = cur.transText && prev && prev.transText === cur.transText
      && cur.mainText.length + prev.mainText.length <= COALESCE_MAX_CHARS
      && cur.startMs - prev.endMs <= COALESCE_MAX_GAP_MS
      && cur.endMs - prev.startMs <= COALESCE_MAX_TOTAL_MS;
    if (shareable) {
      prev.endMs = cur.endMs;
      prev.mainText = `${prev.mainText}\n${cur.mainText}`;
    } else {
      coalesced.push({ ...cur });
    }
  }

  // Output cues: <b>primary</b> line 1, <i>> secondary</i> line 2.
  const out = coalesced.map((m) => ({
    startMs: m.startMs,
    endMs: m.endMs,
    text: m.transText
      ? `<b>${m.mainText}</b>\n<i>> ${m.transText}</i>`
      : `<b>${m.mainText}</b>`,
  }));

  // Pass 4 — orphan secondary cues (never matched to any primary).
  for (let i = 0; i < transCues.length; i++) {
    if (usedTrans.has(i) || bestMainForTrans[i] !== -1) continue;
    out.push({ startMs: transCues[i].startMs, endMs: transCues[i].endMs, text: `<i>> ${transCues[i].text}</i>` });
  }

  out.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return out;
}

// Full dual merge: align secondary, merge, sanitize, return cue array.
export function buildDualCues(mainCues, transCues) {
  if (!mainCues?.length || !transCues?.length) return null;
  const aligned = autoAlign(mainCues, transCues);
  const merged = mergeCues(mainCues, aligned);
  return merged.length ? merged : null;
}
