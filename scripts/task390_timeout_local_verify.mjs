// Task 390 — LOCAL verification of the scaled hard-ship reserve.
// Expectations (local fast CPU; prod 0.1-CPU measured separately):
//   5s budget  → response ≤ ~6s  (hard ship at 3.3s + build)
//   10s budget → response ≤ ~11s (hard ship at 6.7s + build)
//   15s budget → byte-identical contract (hard ship at 10s)
// Contention class: a fresh title fired IMMEDIATELY after the previous
// resolve (its background tail still grinding) must STILL cut at the
// hard-ship line (prod measured 13.7s for a 5s budget before the fix).
const BASE = 'http://127.0.0.1:7163';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sec = (s) => `${(s / 1000).toFixed(1)}s`;
const wall = async (url) => {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await r.json(); } catch { /* empty */ }
  return { ms: Date.now() - t0, status: r.status, body };
};
let pass = 0, fail = 0;
const t = (name, ok, got = '') => { if (ok) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name} → ${got}`); } };

const titles = ['tt15239678', 'tt0117731', 'tt0120737', 'tt0107290', 'tt0114369', 'tt0068646'];
let i = 0;
const fresh = () => titles[i++ % titles.length];

// warm the boot
await wall(`${BASE}/health`);

// P1: 5s budget cold
let r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=5`);
console.log(`P1 5s cold: ${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length}`);
t('P1 5s budget ≤ 7.5s', r.ms <= 7500, sec(r.ms));

// P2: CONTENTION — fresh title immediately (previous tail grinding)
r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=5`);
console.log(`P2 5s under tail: ${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length}`);
t('P2 5s budget under contention ≤ 9s (was 13.7s class)', r.ms <= 9000, sec(r.ms));

// P3: 10s budget
r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=10`);
console.log(`P3 10s: ${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length}`);
t('P3 10s budget ≤ 12.5s', r.ms <= 12500, sec(r.ms));

// P4: 10s under contention
r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=10`);
console.log(`P4 10s under tail: ${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length}`);
t('P4 10s under contention ≤ 13.5s', r.ms <= 13500, sec(r.ms));

// P5: 15s unchanged contract
r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=15`);
console.log(`P5 15s: ${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length}`);
t('P5 15s budget ≤ 17.5s (unchanged contract)', r.ms <= 17500, sec(r.ms));

// P6: warm request fast
r = await wall(`${BASE}/stream/movie/${fresh()}.json?max_timeout=5`);
console.log(`P6 warm: ${sec(r.ms)} streams=${r.body?.streams?.length}`);

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
