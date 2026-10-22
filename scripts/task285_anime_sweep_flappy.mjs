// Task 285 (cont.) — anime sweep, flappy-tolerant round
//
// Re-runs the per-source anime mining sweep across every anime-tagged source
// in the live registry, this time in a FLAPPY-TOLERANT mode:
//   - retry-on-zero (up to 3 attempts per title, 4s gaps) to absorb the
//     documented flap classes (502 windows, 429 cooldowns, embed flaps)
//   - second-title fallback (JJK S1E1) when the primary (Frieren S2E1) stays
//     zero after retries, separating flaps from title-gaps (Task 78 method)
//   - 429 = cooldown class → no retry hammering (documented 10-15min windows)
//   - concurrency 6 (Render 0.1-CPU starvation artifact avoided; isolated
//     probes are the Task 78-measured ground truth)
//
// Output: scripts/task285_anime_sweep_flappy.json + console matrix.

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const OUT = new URL('./task285_anime_sweep_flappy.json', import.meta.url).pathname;

const PROBE_A = { type: 'series', id: 'tmdb:209867:1:1', label: 'Frieren S2E1' };
const PROBE_B = { type: 'series', id: 'tmdb:127532:1:1', label: 'JJK S1E1' };

const ATTEMPTS_MAX = 3;
const RETRY_GAP_MS = 4000;
const CONCURRENCY = 6;
const ATTEMPT_TIMEOUT_MS = 50_000; // server caps handleInternal at 35s

async function probeOnce(sourceId, probe) {
  const url = `${BASE}/debug/source/${sourceId}?type=${probe.type}&id=${probe.id}`;
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ac.signal });
    const ms = Date.now() - t0;
    let body = null;
    try { body = await r.json(); } catch { /* non-JSON */ }
    return {
      http: r.status,
      ms,
      count: typeof body?.count === 'number' ? body.count : null,
      timedOut: body?.timedOut === true,
      error: body?.error || null,
      errLog: (body?.logs || []).find((l) => l.startsWith('[err]')) || null,
      sample: body?.results?.[0]?.meta?.title || null,
    };
  } catch (e) {
    return { http: 0, ms: Date.now() - t0, count: null, timedOut: false, error: String(e).slice(0, 120), errLog: null, sample: null };
  } finally {
    clearTimeout(timer);
  }
}

// Flappy-tolerant probe of one source against one title.
async function probeTitleFlappy(sourceId, probe) {
  const attempts = [];
  for (let i = 1; i <= ATTEMPTS_MAX; i++) {
    const a = await probeOnce(sourceId, probe);
    attempts.push({ n: i, ...a });
    if (typeof a.count === 'number' && a.count > 0) break;            // delivered
    if (a.http === 429) break;                                        // cooldown class — don't hammer
    if (a.http === 404) break;                                        // source absent from registry
    if (i < ATTEMPTS_MAX) await new Promise((r) => setTimeout(r, RETRY_GAP_MS));
  }
  return attempts;
}

function classify(counts, httpCodes) {
  if (httpCodes.includes(404)) return 'ABSENT';
  if (counts.some((c) => c > 0)) {
    // delivered on first effective attempt vs needed a retry
    const first = counts[0];
    return first > 0 ? 'DELIVERING' : 'FLAPPY_RECOVERED';
  }
  if (httpCodes.some((c) => c === 429)) return 'COOLDOWN_429';
  if (httpCodes.every((c) => c === 0)) return 'TRANSPORT_FAIL';
  if (httpCodes.every((c) => c >= 500)) return 'HTTP_5XX';
  return 'ZERO_ALL';
}

async function runPool(items, worker, size) {
  const results = new Map();
  let idx = 0;
  async function lane() {
    while (idx < items.length) {
      const it = items[idx++];
      results.set(it, await worker(it));
    }
  }
  await Promise.all(Array.from({ length: size }, lane));
  return results;
}

const srcRes = await fetch(`${BASE}/sources.json`);
const srcJson = await srcRes.json();
const arr = Array.isArray(srcJson) ? srcJson : srcJson.sources || [];
const animeIds = arr.filter((s) => (s.tags || []).some((t) => /anime/i.test(t))).map((s) => s.id);
console.log(`anime-tagged sources: ${animeIds.length}\n`);

const sweep = [];
await runPool(
  animeIds,
  async (id) => {
    const aAttempts = await probeTitleFlappy(id, PROBE_A);
    const aBest = Math.max(...aAttempts.map((a) => a.count ?? 0));
    let bAttempts = null;
    if (aBest === 0 && !aAttempts.some((a) => a.http === 404)) {
      bAttempts = await probeTitleFlappy(id, PROBE_B);
    }
    const all = bAttempts ? [...aAttempts, ...bAttempts] : aAttempts;
    const counts = all.map((a) => a.count ?? 0);
    const httpCodes = all.map((a) => a.http);
    const verdict = classify(counts, httpCodes);
    const rec = {
      id,
      verdict,
      titleA: { probe: PROBE_A.label, attempts: aAttempts },
      titleB: bAttempts ? { probe: PROBE_B.label, attempts: bAttempts } : null,
      bestCount: Math.max(...counts),
      totalAttempts: all.length,
      totalMs: all.reduce((s, a) => s + a.ms, 0),
    };
    sweep.push(rec);
    console.log(
      `${verdict.padEnd(17)} ${id.padEnd(14)} best=${String(rec.bestCount).padStart(3)} attempts=${all.length}` +
      ` http=[${httpCodes.join(',')}] ${rec.totalMs}ms`
    );
    return rec;
  },
  CONCURRENCY
);

sweep.sort((a, b) => a.verdict.localeCompare(b.verdict) || a.id.localeCompare(b.id));
const tally = {};
for (const r of sweep) tally[r.verdict] = (tally[r.verdict] || 0) + 1;

const out = {
  when: new Date().toISOString(),
  base: BASE,
  mode: 'flappy-tolerant: retry-on-zero x3, 4s gaps, title-B fallback, 429 no-hammer, pool 6',
  probes: { A: PROBE_A, B: PROBE_B },
  tally,
  results: sweep,
};
const fs = await import('fs');
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(`\ntally: ${JSON.stringify(tally)}`);
console.log(`saved: ${OUT}`);
