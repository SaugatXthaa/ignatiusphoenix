#!/usr/bin/env node
// Task 290 diag 5 — merged /stream for the Animo movie: does the universal
// keyless subtitle layer attach tracks to Animo's zero-upstream-track cards?
import { spawn } from 'node:child_process';
const PORT = '7325';
const BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
server.stdout.on('data', (b) => { log += b.toString(); });
server.stderr.on('data', (b) => { log += b.toString(); });
const t0 = Date.now();
while (Date.now() - t0 < 30000) { try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) }); if (r.ok) break; } catch {} await new Promise(r => setTimeout(r, 600)); }

// warm + cold round: judge on the SECOND (warm) round per the house rule
let last = null;
for (let round = 1; round <= 2; round++) {
  const t = Date.now();
  const r = await fetch(`${BASE}/stream/movie/tmdb:372058.json`, { signal: AbortSignal.timeout(60000) });
  const d = await r.json().catch(() => null);
  const streams = d?.streams || [];
  const animo = streams.filter((s) => (s?.name || '').includes('Animo'));
  const withSubs = animo.filter((s) => (s?.subtitles || []).length > 0);
  console.log(`round ${round}: total=${streams.length} animo=${animo.length} animoWithSubs=${withSubs.length} (${Date.now() - t}ms)`);
  if (round === 2) last = { animo, withSubs };
}
if (last.animo.length) {
  const c = last.animo[0];
  console.log('sample animo card:', (c.name || '').slice(0, 70), '| subs:', (c.subtitles || []).length);
  for (const s of (c.subtitles || []).slice(0, 4)) console.log('  sub:', s.lang, (s.label || s.id || '').slice(0, 40), String(s.url || '').slice(0, 80));
} else {
  console.log('NO animo cards in the merged round (cold contention class — rerun to confirm)');
}
server.kill('SIGKILL');
process.exit(0);
