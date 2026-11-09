// Task 504 — local boot E2E: the REAL server boots with the vendor seed file
// present and the seeded store delivers per-title cards through the REAL
// /debug/source/antarctica route. Proves the boot hook (fire-and-forget), the
// flush-drain landing, and per-title delivery incl. the translated One Pace
// seasons + the negative class. Loopback only; no production impact.
import { spawn } from 'node:child_process';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const TMPDB = path.join(os.tmpdir(), `task504-boot-${process.pid}.db`);
const PORT = 7391;
const BASE = `http://127.0.0.1:${PORT}`;

const PASS = []; const FAIL = [];
const t = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => { PASS.push(name); console.log(`  PASS ${name}`); })
  .catch((e) => { FAIL.push(`${name}: ${e.message}`); console.log(`  FAIL ${name}: ${e.message}`); });

const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: `file://${TMPDB}`, SECRET_KEY: 'task504-local-e2e-secret', ADDON_NAME: 'PhoeniX-test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += String(d); });
server.stderr.on('data', (d) => { bootLog += String(d); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jget(p, timeoutMs = 30000) {
  const res = await fetch(`${BASE}${p}`, { signal: AbortSignal.timeout(timeoutMs) });
  return res.json();
}

try {
  // wait for the manifest to answer
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    await sleep(500);
    try { const m = await jget('/manifest.json', 3000); up = !!m.id; } catch { }
  }
  if (!up) throw new Error('server never answered /manifest.json');

  await t('boot hook: the vendor seed log line fired', async () => {
    // the seed is fire-and-forget — its log line can land a second or two after
    // the manifest answers; poll instead of racing it
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !/\[antarctica-seed\] vendor pd-index: staged 1736\/1736/.test(bootLog)) {
      await sleep(300);
    }
    assert.ok(/\[antarctica-seed\] vendor pd-index: staged 1736\/1736/.test(bootLog), 'seed log line missing');
  });

  await t('flush-drain: seeded rows fully land in the SQL tier', async () => {
    const deadline = Date.now() + 25000;
    let ok = 0;
    while (Date.now() < deadline) {
      try {
        const s = await jget('/debug/streamcache', 5000);
        ok = Number(s?.antarcticaIndex?.writesOk || 0);
        if (ok >= 1736) break;
      } catch { }
      await sleep(400);
    }
    assert.ok(ok >= 1736, `antarcticaIndex.writesOk=${ok} (want ≥1736)`);
  });

  const probes = [
    ['OnePiece S22E3 (translated pack rows)', 'series', 'tmdb:37854:22:3', 1],
    ['OnePiece S1E1',                         'series', 'tmdb:37854:1:1', 1],
    ['HOTD S03E01 (bare class A seed row)',   'series', 'tt11198330:3:1', 1],
    ['class-B r2.dev movie (Friday Night)',   'movie',  'tt0165583', 1],
    ['BreakingBad — negative (not seeded)',   'series', 'tt0903747:1:1', 0],
  ];
  for (const [label, type, id, min] of probes) {
    await t(`serve: ${label} → ≥${min}`, async () => {
      let j;
      try {
        j = await jget(`/debug/source/antarctica?type=${type}&id=${encodeURIComponent(id)}&wait=15000`, 40000);
      } catch (e) {
        // dump the server log on any transport failure — a silent crash must
        // never look like a serving regression
        console.log(`  --- bootLog tail on fetch failure ---\n${bootLog.slice(-1500)}`);
        throw e;
      }
      const n = Number(j?.count || 0);
      assert.ok(n >= min, `count=${n} logs=${(j?.logs || []).slice(0, 4).join(' | ').slice(0, 300)}`);
      if (min > 0) {
        const d = String(j?.results?.[0]?.meta?.description || '');
        assert.ok(/own index|self-grown|One Pace recut/.test(d), `unexpected lane face: ${d.slice(0, 120)}`);
      }
    });
  }
} finally {
  try { server.kill('SIGKILL'); } catch { }
}
console.log(`\ntask504_boot_e2e: ${PASS.length} pass, ${FAIL.length} fail`);
if (FAIL.length) { console.log(FAIL.map((f) => `  ✗ ${f}`).join('\n')); process.exitCode = 1; }
try { fs.unlinkSync(TMPDB); } catch { }
