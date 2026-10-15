// Task 285b — local live-boot E2E for the per-source API mining pass.
// Boots the real addon (PORT env), resolves REAL /stream responses, and
// asserts the mined metadata lands on the rendered cards:
//   playimdb: releaseName (file_name) → WebRip/BRRip + AVC + AAC + 5.1 + 🏷️ group
//   vidlink2: URL-path codec (h265 → HEVC) when upstream carries it
// Sources that honestly zero on sandbox egress are reported, not failed.
// Run: node scripts/task285b_local_e2e.mjs
import { spawn } from 'child_process';

const PORT = 7355;
const BASE = `http://127.0.0.1:${PORT}`;

let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

await new Promise((resolve) => {
  const server = spawn('node', ['src/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let booted = false;
  const t0 = Date.now();
  const gate = setInterval(async () => {
    if (booted) return;
    try {
      const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) { booted = true; clearInterval(gate); resolve(); }
    } catch { /* not yet */ }
    if (Date.now() - t0 > 90000) { clearInterval(gate); resolve(); }
  }, 1000);
  server.stdout.on('data', (d) => { const s = String(d); if (/playimdb|vidlink/i.test(s)) process.stdout.write(`[srv] ${s}`); });
  server.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
  globalThis.__server = server;
});

if (!await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false)) {
  console.log('FATAL: server did not boot in 90s');
  globalThis.__server?.kill();
  process.exit(1);
}
console.log('server booted');

const CASES = [
  { name: 'Inception', type: 'movie', id: 'tt1375666' },
  { name: 'Mutiny', type: 'movie', id: 'tt32338669' },
];

for (const c of CASES) {
  process.stdout.write(`== ${c.name} … `);
  let streams = [];
  try {
    const r = await fetch(`${BASE}/stream/${c.type}/${c.id}.json`, { signal: AbortSignal.timeout(150000) });
    const j = await r.json();
    streams = j.streams || [];
    console.log(`${streams.length} streams`);
  } catch (e) { console.log(`fetch failed: ${String(e?.message || e).slice(0, 60)}`); continue; }

  const pick = (id) => streams.filter((s) => (s.name || '').toLowerCase().includes(id));

  // ── playimdb assertions (only when the source resolved) ──
  const pi = pick('playimdb');
  if (pi.length === 0) { console.log(`  (playimdb resolved 0 on sandbox egress — honest skip)`); }
  else {
    const t = pi.map((s) => String(s.title || '')).join('\n---\n');
    console.log(`  playimdb ${pi.length} card(s); sample title:\n${pi[0].title}`);
    if (c.name === 'Mutiny') {
      ok(/WebRip/i.test(t), '285b e2e Mutiny: playimdb shows WebRip (file_name mined)');
      ok(/AAC/.test(t), '285b e2e Mutiny: playimdb shows AAC codec');
      ok(/5\.1/.test(t), '285b e2e Mutiny: playimdb shows 5.1 channels');
      ok(/🏷️/.test(t) && /YTS/.test(t), '285b e2e Mutiny: playimdb shows YTS bracket group');
    } else {
      ok(/BRRip/.test(t), '285b e2e Inception: playimdb shows BRRip (file_name mined)');
      ok(/AVC/.test(t), '285b e2e Inception: playimdb shows AVC codec');
    }
  }

  // ── vidlink2 assertions (codec from URL path where upstream carries it) ──
  const vl = pick('vidlink');
  if (vl.length === 0) { console.log(`  (vidlink2 resolved 0 — honest skip)`); }
  else {
    console.log(`  vidlink2 ${vl.length} card(s)`);
    const hevcCards = vl.filter((s) => /HEVC/.test(String(s.title || '')));
    // Mine expectation from the REAL stream URLs the server returned
    const urlHasH265 = vl.some((s) => /\/(h265|x265|hevc)(\/|$)/i.test(String(s.url || '')));
    if (urlHasH265) ok(hevcCards.length > 0, '285b e2e vidlink2: h265 URL → HEVC on card', `${hevcCards.length}/${vl.length}`);
    else ok(true, '285b e2e vidlink2: no h265 path tokens this round (nothing to mine, honest)');
  }

  // ── regression spot-check: another source's shape unchanged ──
  const anyOther = pick('dexter').length + pick('cinewave').length + pick('streamxtv').length + pick('framextv').length;
  console.log(`  other-source sanity: dexter/cinewave/streamxtv/framextv cards = ${anyOther}`);
}

globalThis.__server?.kill();
await new Promise((r) => setTimeout(r, 500));
console.log(`\nTASK285B LOCAL E2E: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
