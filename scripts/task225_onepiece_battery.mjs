// Task 225: full-source live probe battery for one title.
// Usage: node scripts/task225_onepiece_battery.mjs <baseUrl> <type> <id> <tag>
// Probes every registered source via /debug/source/<id>?type=<type>&id=<id>,
// tallies stream counts, writes JSON artifact to scripts/task225_<tag>.json

const BASE = process.argv[2] || 'http://127.0.0.1:7100';
const TYPE = process.argv[3] || 'series';
const ID = process.argv[4] || 'tmdb:37854:1:1';
const TAG = process.argv[5] || 'local_onepiece';

const CONC = 10;
const PER_SRC_TIMEOUT_MS = 120000;

const manifest = await (await fetch(`${BASE}/manifest.json`)).json();
// source ids come from the boot log; fetch via a debug listing if present, else parse from health
let ids = [];
try {
  const h = await (await fetch(`${BASE}/health`)).json();
  ids = h.sources || [];
} catch {}

if (!ids.length) {
  // fallback: parse from boot log not available remotely — use known list via /debug/config
  const cfg = await fetch(`${BASE}/debug/config`).then(r => r.json()).catch(() => null);
  ids = cfg?.sources?.map(s => s.id) || [];
}
if (!ids.length) { console.error('no source list'); process.exit(1); }

console.log(`probing ${ids.length} sources on ${BASE} for ${TYPE} ${ID}`);

const results = [];
let idx = 0;
async function worker(wid) {
  while (idx < ids.length) {
    const i = idx++;
    const id = ids[i];
    const t0 = Date.now();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), PER_SRC_TIMEOUT_MS);
      const r = await fetch(`${BASE}/debug/source/${encodeURIComponent(id)}?type=${TYPE}&id=${encodeURIComponent(ID)}`, { signal: ctrl.signal });
      clearTimeout(timer);
      const j = await r.json();
      results.push({ id, http: r.status, count: j.count ?? null, ms: Date.now() - t0, err: j.error || null });
      process.stdout.write(`[${wid}] ${id}: ${j.count ?? '?'} (${Math.round((Date.now()-t0)/1000)}s)\n`);
    } catch (e) {
      results.push({ id, http: 0, count: null, ms: Date.now() - t0, err: String(e.message || e).slice(0, 120) });
      process.stdout.write(`[${wid}] ${id}: ERR ${String(e.message || e).slice(0, 80)}\n`);
    }
  }
}
await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i + 1)));

results.sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
const withStreams = results.filter(r => (r.count ?? 0) > 0);
const zero = results.filter(r => r.count === 0);
const errored = results.filter(r => r.count === null);
console.log(`\n===== SUMMARY ${TAG}: ${TYPE} ${ID} =====`);
console.log(`total=${results.length} withStreams=${withStreams.length} zero=${zero.length} errored=${errored.length}`);
console.log('\n-- WITH STREAMS --');
withStreams.forEach(r => console.log(`  ${r.id}: ${r.count} (${Math.round(r.ms/1000)}s)`));
console.log('\n-- ZERO --');
zero.forEach(r => console.log(`  ${r.id} (${Math.round(r.ms/1000)}s)`));
console.log('\n-- ERRORED --');
errored.forEach(r => console.log(`  ${r.id}: ${r.err}`));

const fs = await import('fs');
const artPath = new URL(`./task225_${TAG}.json`, import.meta.url);
fs.writeFileSync(artPath, JSON.stringify({ base: BASE, type: TYPE, id: ID, at: new Date().toISOString(), results }, null, 2));
console.log(`\nartifact: ${artPath.pathname}`);
