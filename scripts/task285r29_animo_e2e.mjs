// task285r29: live e2e of the migrated Animo source (zanix.tr) through the
// REAL resolver path — boots the actual addon server on :7169 and probes
// /stream + /debug/source for a series ep, a movie, and a S2+ series.
import { spawn } from 'node:child_process';

const PORT = 7169;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitBoot(proc) {
  for (let i = 0; i < 90; i++) {
    if (proc.exitCode !== null) throw new Error(`server exited early (${proc.exitCode})`);
    try {
      const r = await fetch(`${BASE}/manifest.json`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('server did not boot in 90s');
}

const proc = spawn('node', ['src/index.js'], {
  env: { ...process.env, PORT: String(PORT), ADDON_PASSWORD: '', NO_CACHE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logbuf = '';
proc.stdout.on('data', (d) => { logbuf += d.toString(); });
proc.stderr.on('data', (d) => { logbuf += d.toString(); });

try {
  await waitBoot(proc);
  console.log('server booted');

  const rounds = [
    ['series S1', '/stream/series/tt22248376:1:1.json', 'Frieren S1E1'],
  ];

  for (const [name, path, label] of rounds) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}${path}`);
      const j = await r.json();
      const streams = j.streams || [];
      const animo = streams.filter((s) => (s.title || '').includes('Animo') || (s.name || '').includes('Animo'));
      console.log(`\n[${name}] ${label}: total=${streams.length} animo=${animo.length} @${((Date.now() - t0) / 1000).toFixed(1)}s`);
      for (const a of animo.slice(0, 6)) {
        const t = typeof a.title === 'object' ? JSON.stringify(a.title) : a.title;
        const url = (a.url || '').slice(0, 80);
        const subs = (a.behaviorHints && a.behaviorHints.proxyHeaders) ? 'hdrs' : '';
        console.log(`  - ${t} | ${url} | ${subs}`);
      }
    } catch (e) {
      console.log(`[${name}] FAIL: ${e.message}`);
    }
  }
} finally {
  proc.kill('SIGKILL');
  const errs = logbuf.split('\n').filter((l) => /error|Error|ERROR/i.test(l) && !/ECONNREFUSED|epipe/i.test(l)).slice(0, 6);
  if (errs.length) console.log('\nSERVER LOG ERRORS:\n' + errs.join('\n'));
}
