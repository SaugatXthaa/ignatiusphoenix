#!/usr/bin/env node
// task314 — measure the cinecat flappy-round class on prod (new Render URL).
// Solo /debug/source/cinecat rounds + merged /stream cinecat presence for
// Frieren S1E1 + AOT S1E1, N consecutive samples, timing evidence.
// Usage: BASE=https://ignatiusphoenix-r82q.onrender.com node task314_prod_cinecat_probe.mjs [N]

const BASE = process.env.BASE || 'https://ignatiusphoenix-r82q.onrender.com';
const N = parseInt(process.argv[2], 10) || 4;
const FRIEREN = 'tt5171438:1:1'; // Frieren S1E1
const AOT = 'tt9384534:1:1';     // Attack on Titan S1E1 ( waited — use the right id)

const results = { base: BASE, startedAt: new Date().toISOString(), samples: [] };

async function jf(url, timeoutMs = 60000) {
  const t0 = Date.now();
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    clearTimeout(timer);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { ms: Date.now() - t0, status: res.status, json, text: text.slice(0, 400) };
  } catch (e) {
    return { ms: Date.now() - t0, status: 0, error: String(e?.message || e).slice(0, 120) };
  }
}

for (let i = 1; i <= N; i++) {
  const s = { sample: i, at: new Date().toISOString() };
  // solo round
  const solo = await jf(`${BASE}/debug/source/cinecat?type=series&id=${encodeURIComponent(FRIEREN)}`);
  s.solo = {
    ms: solo.ms,
    status: solo.status,
    count: Array.isArray(solo.json) ? solo.json.length : (solo.json?.count ?? solo.json?.streams?.length ?? null),
    keys: solo.json && !Array.isArray(solo.json) ? Object.keys(solo.json).slice(0, 12) : undefined,
    echo: solo.json && !Array.isArray(solo.json) ? {
      durationMs: solo.json.durationMs, queueMs: solo.json.queueMs, status: solo.json.status,
      error: solo.json.error, clientBudgetMs: solo.json.clientBudgetMs,
    } : undefined,
  };
  results.samples.push(s);
  console.log(JSON.stringify(s));
  await new Promise((r) => setTimeout(r, 1500));
}

console.log('==== SUMMARY ====');
const counts = results.samples.map((s) => s.solo.count);
console.log(JSON.stringify({ soloCounts: counts, flappy: counts.some((c) => c === 0) }));
await import('fs').then((fs) => fs.writeFileSync('/tmp/task314_prod_probe.json', JSON.stringify(results, null, 1)));
