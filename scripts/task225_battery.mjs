// Task 225: per-source battery on prod for One Piece S1E1 (tmdb:37854:1:1).
// Probes /debug/source/<id>?type=series&id=tmdb:37854:1:1 with bounded
// concurrency, classifies each source: OK (>0), ZERO (fast honest 0),
// TIMEOUT, ERROR. Output: scripts/task225_battery.json + console table.
const PROD = process.env.PROD || 'https://ignatiusphoenix-r82q.onrender.com';
const ID = process.env.PROBE_ID || 'tmdb:37854:1:1';
const CONC = parseInt(process.env.CONC || '4', 10);

const src = await (await fetch(`${PROD}/sources.json`)).json();
const ids = (Array.isArray(src) ? src : src.sources || []).map(s => s.id || s);
console.log(`probing ${ids.length} sources @ ${PROD} for ${ID}, conc=${CONC}`);

const results = [];
let done = 0;
async function probe(id) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${PROD}/debug/source/${id}?type=series&id=${encodeURIComponent(ID)}`, {
      signal: AbortSignal.timeout(50000),
    });
    const j = await r.json();
    const rec = {
      id,
      count: j.count ?? 0,
      ms: j.durationMs ?? (Date.now() - t0),
      timedOut: !!j.timedOut,
      error: j.error || null,
      logs: (j.logs || []).slice(0, 8),
      sample: (j.results || []).slice(0, 1).map(x => ({ url: x.url, format: x.format, meta: x.meta })),
    };
    results.push(rec);
  } catch (e) {
    results.push({ id, count: 0, ms: Date.now() - t0, fetchError: String(e).slice(0, 120), logs: [] });
  }
  done++;
  if (done % 10 === 0) console.log(`  ...${done}/${ids.length}`);
}

const queue = [...ids];
const workers = Array.from({ length: CONC }, async () => {
  while (queue.length) {
    const id = queue.shift();
    if (!id) break;
    await probe(id);
  }
});
await Promise.all(workers);

const order = { timeout: 0, err: 1, zero: 2, ok: 3 };
const cls = r => r.timedOut ? 'timeout' : (r.fetchError || r.error) ? 'err' : r.count > 0 ? 'ok' : 'zero';
results.sort((a, b) => (order[cls(a)] - order[cls(b)]) || (b.ms - a.ms));

console.log('\n=== CLASSIFIED (slowest first per class) ===');
for (const r of results) {
  const c = cls(r);
  const tag = c === 'ok' ? 'OK   ' : c === 'zero' ? 'ZERO ' : c === 'timeout' ? 'TMO  ' : 'ERR  ';
  console.log(`${tag} ${r.id.padEnd(22)} ${String(r.count).padStart(3)} cards  ${(r.ms / 1000).toFixed(1)}s`);
}

await (await import('node:fs/promises')).writeFile(
  new URL('./task225_battery.json', import.meta.url),
  JSON.stringify({ id: ID, prod: PROD, at: new Date().toISOString(), results }, null, 2)
);
const tally = results.reduce((m, r) => { m[cls(r)] = (m[cls(r)] || 0) + 1; return m; }, {});
console.log('\nTALLY:', JSON.stringify(tally));
