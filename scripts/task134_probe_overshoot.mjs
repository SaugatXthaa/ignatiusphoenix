// Task 134 probe — localize the post-budget-cut response overshoot.
// Client-observed 29.8s on a 5s budget; budget-cut logged at 5s. Correlate:
//   "client budget 5000ms hit" (resolver cut)
//   "Returning N streams"      (card build done)
//   "→ N streams in Dms"       (route-level duration around resolve)
// vs the client wall time.
import { spawn } from 'child_process';
import zlib from 'zlib';

const PORT = 7154;
const BASE = `http://127.0.0.1:${PORT}`;
const SID = 't' + Date.now().toString(36) + 'zp134';
const TT = 'tt0816692'; // Interstellar (cold for a fresh in-memory store)

function encodeSegment(obj) {
  return 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString('hex');
}

const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
const lineTimes = []; // [wallMsSinceT0, line]
server.stdout.on('data', (d) => {
  const text = d.toString();
  bootLog += text;
  for (const l of text.split('\n')) {
    if (l.trim()) lineTimes.push([Date.now(), l.trim()]);
  }
});
server.stderr.on('data', (d) => { bootLog += d; });

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

try {
  await waitUp();
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const allIds = reg.map((s) => s.id).filter(Boolean);
  const snap = { sync_id: SID, max_timeout: 5, formatter_name: '{stream.provider}', formatter_description: '{stream.fullTitle}' };
  for (const id of allIds) snap[`source_${id}`] = 'on';
  for (const rank of [2160, 1440, 1080, 720, 480, 360]) snap[`res_${rank}`] = 'on';
  await fetch(`${BASE}/api/config/${SID}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snap) });

  const seg = encodeSegment(snap);
  const t0 = Date.now();
  const r = await (await fetch(`${BASE}/${seg}/stream/movie/${TT}.json`)).json();
  const wall = Date.now() - t0;
  console.log(`CLIENT wall time: ${(wall / 1000).toFixed(1)}s · streams=${(r.streams || []).length}`);
  console.log('── server log (timestamped, request window) ──');
  for (const [ts, l] of lineTimes) {
    if (/stream movie|budget|Returning|streams in|early ship|store (hit|miss)|tmdb|subtitle|granite|natsuki/i.test(l) && ts >= t0 - 2000) {
      console.log(`  +${((ts - t0) / 1000).toFixed(1)}s  ${l.slice(0, 170)}`);
    }
  }
} catch (e) {
  console.error('PROBE ERROR', e);
} finally {
  server.kill('SIGKILL');
}
