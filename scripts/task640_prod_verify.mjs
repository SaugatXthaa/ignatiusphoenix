// Task 640 — production verification of the adaptive hard-ship reserve.
// 10 cold rounds (distinct titles, max_timeout=45): track wall, streams,
// hardShipLineMs (the used line) and hardShipSamples (window size). Expected:
// rounds 1-8 identical to 1.9.458 (static 27s line), rounds 9-10 the measured
// reserve deepens the line; wall <= 45s in EVERY round (the Task-620 law).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const TITLES = ['tt0448115', 'tt0325980', 'tt0266543', 'tt0435761', 'tt0993846', 'tt1706620', 'tt2278388', 'tt4633694', 'tt6184708', 'tt6791350'];
for (let i = 0; i < TITLES.length; i++) {
  const t0 = Date.now();
  let d;
  try {
    const res = await fetch(`${BASE}/debug/stream?type=movie&id=${TITLES[i]}&max_timeout=45`, { signal: AbortSignal.timeout(100000) });
    d = await res.json();
  } catch (e) { console.log(`R${i + 1} ${TITLES[i]}: FETCH FAILED ${e.message}`); continue; }
  const wall = Date.now() - t0;
  const s = d.sources || [];
  const settled = s.filter(t => t.status === 'ok').length;
  const delivered = s.reduce((a, t) => a + (t.delivered || 0), 0);
  const overBudget = d.totalMs > 45000 ? ' OVER-BUDGET!' : '';
  console.log(`R${i + 1} ${TITLES[i]}: wall=${wall}ms resolve=${d.totalMs}ms${overBudget} streams=${d.totalStreams} settled=${settled}/${s.length} deliveredSum=${delivered} line=${d.hardShipLineMs} samples=${d.hardShipSamples} partial=${d.partial}`);
  await new Promise(r => setTimeout(r, 4000));
}
