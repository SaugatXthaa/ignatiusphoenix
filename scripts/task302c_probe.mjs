// Task 302c — end-to-end probe: boot the real server as a child process,
// hit /debug/source on runtime-stashing sources with catalog-correct
// titles, and report speed-line (Mbps/Kbps) + duration coverage per card.
// Verifies the widened §10b runtime ladder flows into REAL release names
// (h/m stashes on Bollywood direct-file sources → bytes÷runtime estimate).
//
// Run: node scripts/task302c_probe.mjs
import { spawn } from 'child_process';

const BASE = process.env.BASE || 'http://127.0.0.1:7199';
const PORT = new URL(BASE).port || '7199';
const REMOTE = !!process.env.REMOTE; // REMOTE=1 → probe an already-running BASE (prod), no local child
const probes = [
  ['playimdb', 'movie', 'tt8178634'],       // RRR — playimdb "⏱️ 96 min" title stash
  ['bollyflix', 'movie', 'tt8178634'],      // RRR — Bollywood direct-file class
  ['moviesdrivev2', 'movie', 'tt8178634'],  // RRR — h/m release-name class
  ['fourkhdhubone', 'movie', 'tt2119532'],  // Hacksaw Ridge — sizes provenance
];

const child = REMOTE ? null : spawn('node', ['src/index.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let boot = '';
if (child) {
  child.stdout.on('data', (d) => { boot += d; });
  child.stderr.on('data', (d) => { boot += d; });
}

const waitListening = async () => {
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) return true; } catch {}
  }
  return false;
};

const up = REMOTE ? true : await waitListening();
if (!up) {
  console.log('BOOT FAIL — last log lines:');
  console.log(boot.split('\n').slice(-15).join('\n'));
  child?.kill('SIGKILL');
  process.exit(1);
}
console.log('server up');

for (const [sid, type, id] of probes) {
  try {
    const r = await fetch(`${BASE}/debug/source/${sid}?type=${type}&id=${id}&wait=25000`);
    const j = await r.json();
    const rs = j.results || [];
    let spd = 0, dur = 0, est = 0;
    const rows = [];
    for (const x of rs) {
      const s = x.stream || x;
      const m = s.meta || {};
      const b = (s.description || '') + ' ' + (s.title || '');
      if (/Mbps|Kbps/.test(b)) spd++;
      if (m.durationMinutes != null || /\d+h/.test(b) || /\d{2,3}\s*min/i.test(b)) dur++;
      if (m.bitrateEstimate != null) est++;
      rows.push(`dm=${m.durationMinutes ?? '-'} be=${m.bitrateEstimate ?? '-'} bytes=${m.bytes ?? '-'} :: ${b.replace(/\n/g, ' | ').slice(0, 110)}`);
    }
    console.log(`\n== ${sid} ${id}: ${rs.length} results, timedOut=${j.timedOut}, speed-line=${spd}, duration=${dur}, bitrateEstimate=${est}`);
    if (rs[0]) console.log('  raw[0]:', JSON.stringify(rs[0]).slice(0, 600));
    rows.slice(0, 4).forEach((x) => console.log('  -', x));
  } catch (e) {
    console.log(`== ${sid} probe error: ${e.message}`);
  }
}

// Full-pipeline pass: the real /stream endpoint runs sources → resolver →
// enrichMeta (§10b ladder) → §10c estimate → formatter. Count observables.
try {
  const r = await fetch(`${BASE}/stream/movie/tt8178634.json`);
  const j = await r.json();
  const streams = j.streams || [];
  let dur = 0, spd = 0, hmdur = 0;
  const samples = [];
  for (const s of streams) {
    const b = `${s.description || ''} ${s.title || ''}`;
    if (/⏱️|\d{2,3}\s*min/i.test(b)) dur++;
    if (/\d+h/.test(b)) hmdur++;
    if (/~\s?[\d.]+\s?(Mbps|Kbps)/.test(b)) spd++;
    if (samples.length < 3 && (/~\s?[\d.]+\s?(Mbps|Kbps)/.test(b) || /⏱️|\d{2,3}\s*min/i.test(b))) {
      samples.push(`${(s.name || '').slice(0, 40)} :: ${b.replace(/\n/g, ' | ').slice(0, 160)}`);
    }
  }
  console.log(`\n== /stream RRR: ${streams.length} cards, duration-marker=${dur} (h/m=${hmdur}), speed-line=${spd}`);
  samples.forEach((x) => console.log('  *', x));
} catch (e) {
  console.log(`== /stream probe error: ${e.message}`);
}

child?.kill('SIGKILL');
process.exit(0);
