// Task 264 — local (sandbox-egress) probe of the 4 removal-candidate sources
// through the REAL handleInternal chain: boot the addon, hit /debug/source.
// Verdict logic: if a source delivers locally but zeros on prod → egress-gate
// class; if it zeros locally too → upstream/code breakage class.
import { spawn } from 'child_process';

const PORT = 7064;
const BASE = `http://127.0.0.1:${PORT}`;

const PROBES = [
  ['reanime',     'series', 'tmdb:209867:1:1'],   // Frieren S1E1 (anime id shape)
  ['cinefreak',   'movie',  'tt1375666'],          // Inception
  ['cinefreak',   'movie',  'tt0903747'],          // control (same id prod saw)
  ['multishows',  'movie',  'tt1375666'],          // Inception
  ['movielinkbd', 'movie',  'tt1375666'],          // Inception
];

const srv = spawn('node', ['src/index.js'], {
  env: { ...process.env, PORT: String(PORT), MLB_SOLVER_WATCH: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
srv.stdout.on('data', d => { bootLog += d; });
srv.stderr.on('data', d => { bootLog += d; });

async function waitReady(ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch {}
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}

const ready = await waitReady(90000);
console.log('BOOT ready=', ready, 'sources=', (bootLog.match(/(\d+) sources/i) || [])[1] || '?');
if (!ready) { console.log(bootLog.slice(-2000)); srv.kill('SIGKILL'); process.exit(1); }

for (const [id, type, raw] of PROBES) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${id}?type=${type}&id=${encodeURIComponent(raw)}`,
      { signal: AbortSignal.timeout(60000) });
    const d = await r.json();
    console.log(`\n== ${id} ${type} ${raw}`);
    console.log('count:', d.count, 'dur:', d.durationMs, 'err:', d.error || null);
    for (const l of (d.logs || []).slice(0, 8)) console.log(' LOG:', String(l).slice(0, 160));
    for (const s of (d.results || []).slice(0, 2)) console.log(' CARD:', String(s.name || s.title || '').slice(0, 90));
  } catch (e) {
    console.log(`\n== ${id} ${type} ${raw} → PROBE-ERR ${e.message}`);
  }
  console.log('wall:', Date.now() - t0, 'ms');
}

srv.kill('SIGKILL');
process.exit(0);
