#!/usr/bin/env node
// Task 500 — StreamHG/Movix /proxy hang: LOCAL reproduction with logs.
// Boots the addon on :7337, runs a real merged /stream round (the extractor
// chain resolves the StreamHG embed → master.m3u8), then hits the local
// /proxy card and streams the server log to pinpoint the hung rung.
// Run: node scripts/task500_movix_repro.mjs
import { spawn } from 'child_process';

const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 7337;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('booting addon on :' + PORT + ' …');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const logs = [];
srv.stdout.on('data', (d) => { const s = String(d); logs.push(s); });
srv.stderr.on('data', (d) => { const s = String(d); logs.push(s); });

async function waitReady() {
  for (let i = 0; i < 90; i++) {
    try {
      const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return true;
    } catch { }
    await sleep(1000);
  }
  return false;
}

try {
  if (!await waitReady()) throw new Error('server not ready');
  console.log('server ready — running merged Iron Man round (extractor chain live)…');
  const t0 = Date.now();
  const rr = await fetch(`${BASE}/stream/movie/tmdb:1726.json`, { signal: AbortSignal.timeout(110000) });
  const rd = await rr.json();
  console.log(`round: HTTP ${rr.status} ${(rd.streams || []).length} cards in ${Date.now() - t0}ms`);
  const mv = (rd.streams || []).filter(c => /Movix/i.test(c.name || ''));
  console.log(`movix cards: ${mv.length}`);
  for (const c of mv) console.log('  ', (c.name || '').slice(0, 60), '::', (c.url || '').slice(0, 110));
  if (!mv.length) {
    console.log('NO movix card locally (sandbox egress may be blocked at the embed step) — dumping recent logs:');
    console.log(logs.join('').split('\n').filter(l => /movix|streamhg|wishonly/i.test(l)).slice(-10).join('\n'));
    process.exit(2);
  }
  const card = mv.find(c => /wishonly|streamhg/i.test(c.url || '')) || mv[0];
  console.log(`\nprobing local /proxy (${(Date.now() / 1000 | 0)}): ${(card.url || '').slice(0, 120)}`);
  const mark = logs.length;
  try {
    const t1 = Date.now();
    const pr = await fetch(card.url, { headers: { Range: 'bytes=0-131071', Accept: '*/*' }, signal: AbortSignal.timeout(70000) });
    const pb = await pr.arrayBuffer();
    console.log(`PROXY RESULT: HTTP ${pr.status} in ${Date.now() - t1}ms bytes=${pb.byteLength} ct=${pr.headers.get('content-type')}`);
  } catch (e) {
    console.log(`PROXY RESULT: ${String(e).slice(0, 120)} after ${70}s budget`);
  }
  console.log('\n── server logs since probe ──');
  const since = logs.slice(mark).join('');
  const interesting = since.split('\n').filter(l => /proxy|wishonly|streamhg|lecteurvideo|movix|retry|tier|fallback|upstream|error|HEAD/i.test(l));
  console.log(interesting.slice(-40).join('\n') || '(no matching log lines)');
} catch (e) {
  console.error('repro error:', String(e).slice(0, 200));
} finally {
  srv.kill('SIGTERM');
}
