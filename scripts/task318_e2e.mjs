// Task 318 e2e — settings-sync semantics across every install form + febbox token delivery
// Boots the REAL server on :7184 with an isolated store, seeds an account via
// /api/config/save, and probes all request forms.
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, rmSync } from 'node:fs';

const PORT = 7184;
const BASE = `http://localhost:${PORT}`;
const STORE = '/tmp/task318_sync.json';
const DBFILE = '/tmp/task318_users.db';
const LOG = '/tmp/task318_e2e_server.log';
rmSync(STORE, { force: true });
rmSync(DBFILE, { force: true });
rmSync(LOG, { force: true });

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); }
}

// boot
const server = spawn('node', ['src/index.js'], {
  cwd: '/home/z/my-project/phoenix-analysis',
  env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: STORE, DATABASE_URL: `file://${DBFILE}`, SECRET_KEY: 'task318-e2e-secret' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.pipe((await import('node:fs')).createWriteStream(LOG, { flags: 'a' }));
server.stderr.pipe((await import('node:fs')).createWriteStream(LOG, { flags: 'a' }));
await new Promise((resolve) => setTimeout(resolve, 7000));

try {
  const boot = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(15000) });
  ok('server boots', boot.status === 200);

  // ── seed account: primary en, secondary ko, dual on, febbox token ──
  const saveRes = await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: {
        sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on',
        febbox_ui_token: 'eyJ-e2e-fake-token', subsource_api_key: '', sub_era: 'account2',
        source_moviebox: 'on', source_aether: 'on', source_peckle: 'on', source_cinecat: 'on',
      },
      password: 'pw-e2e-318',
    }),
    signal: AbortSignal.timeout(30000),
  });
  const saveJson = await saveRes.json().catch(() => ({}));
  ok('account seeded', saveRes.status === 200 && saveJson.userUUID, JSON.stringify(saveJson).slice(0, 120));
  const uuid = saveJson.userUUID;

  // ── t1: config-less /subtitles → owner-default carries en+ko dual ──
  const r1 = await fetch(`${BASE}/subtitles/movie/tt1375666.json`, { signal: AbortSignal.timeout(60000) });
  const j1 = await r1.json().catch(() => null);
  const cfg1 = r1.headers.get('x-phoenix-subs-debug') || '';
  ok('t1 config-less resolves owner-default', cfg1.includes('cfgSrc=owner-default'), cfg1);
  ok('t1 dual renders under primary lang + ko singles', j1?.subtitles?.some(s => s.lang === 'en' && s.dual) && j1.subtitles.some(s => s.lang === 'ko'), `langs=${[...new Set((j1?.subtitles || []).map(s => s.lang))].slice(0, 6)}`);
  ok('t1 dual labeled', (j1?.subtitles || []).some(s => /Dual \(ENG\+KOR\)/.test(s.label)));

  // ── t2: stale query echo (old install params) → owner WINS (sync) ──
  const r2 = await fetch(`${BASE}/subtitles/movie/tt1375666.json?sub_langs_primary=ja&sub_langs_secondary=zh&sub_dual=off`, { signal: AbortSignal.timeout(60000) });
  const j2 = await r2.json().catch(() => null);
  const cfg2 = r2.headers.get('x-phoenix-subs-debug') || '';
  ok('t2 stale echo synced to owner', cfg2.includes('owner-sync'), cfg2);
  ok('t2 langs = en-primary dual (not the stale ja/zh)', j2?.subtitles?.some(s => s.lang === 'en' && s.dual) && !j2.subtitles.some(s => s.lang === 'ja+zh'), `langs=${[...new Set((j2?.subtitles || []).map(s => s.lang))].slice(0, 6)}`);

  // ── t3: query sync_id echo resolves the STORE (live snapshot) ──
  const sidRes = await fetch(`${BASE}/debug/configsync`, { signal: AbortSignal.timeout(15000) });
  const sidJson = await sidRes.json().catch(() => null);
  const accountEntry = (sidJson?.entries || []).find(e => /^u[0-9a-f]/.test(e.sid));
  ok('t3 store has account entry', !!accountEntry, JSON.stringify(sidJson?.entries?.map(e => e.sid) || []));
  if (accountEntry) {
    // read the REAL sid from the isolated store file (list or map shape)
    const storeRaw = JSON.parse(readFileSync(STORE, 'utf8'));
    const bag = Array.isArray(storeRaw.entries) ? storeRaw.entries.map(e => e.sid)
      : (typeof storeRaw.entries === 'object' && storeRaw.entries ? Object.keys(storeRaw.entries) : Object.keys(storeRaw));
    const realSid = bag.find(k => /^u[0-9a-f]{32}$/i.test(String(k))) || null;
    ok('t3 real sid recovered', !!realSid, `keys=${Object.keys(bag).length}`);
    if (realSid) {
      const r3 = await fetch(`${BASE}/subtitles/movie/tt1375666.json?sync_id=${encodeURIComponent(realSid)}&sub_langs_primary=ja`, { signal: AbortSignal.timeout(60000) });
      const cfg3 = r3.headers.get('x-phoenix-subs-debug') || '';
      ok('t3 sync_id echo → query-sync-store', cfg3.includes('cfgSrc=query-sync-store'), cfg3);
      const j3 = await r3.json().catch(() => null);
      ok('t3 store snapshot dual under primary lang', j3?.subtitles?.some(s => s.lang === 'en' && s.dual));
    }
  }

  // ── t4: dashboard UPDATE propagates (sync propagation) ──
  const save2 = await fetch(`${BASE}/api/config/save`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userUUID: uuid, password: 'pw-e2e-318',
      config: {
        sub_langs_primary: 'en', sub_langs_secondary: 'ar', sub_dual: 'on',
        febbox_ui_token: 'eyJ-e2e-fake-token', sub_era: 'account2',
        source_moviebox: 'on', source_aether: 'on', source_peckle: 'on', source_cinecat: 'on',
      },
    }),
    signal: AbortSignal.timeout(30000),
  });
  ok('t4 account updated', save2.status === 200, String(save2.status));
  const r4 = await fetch(`${BASE}/subtitles/movie/tt1375666.json`, { signal: AbortSignal.timeout(60000) });
  const j4 = await r4.json().catch(() => null);
  ok('t4 config-less now serves en+ar (dashboard change reached the app)', (j4?.subtitles || []).some(s => /Dual \(ENG\+ARA\)/.test(s.label)), `duals=${(j4?.subtitles || []).filter(s => s.label.startsWith('Dual')).map(s => s.label)}`);

  // ── t5: febbox token reaches the source through the CONFIG chain ──
  const r5 = await fetch(`${BASE}/debug/source/aether?type=movie&id=tt1375666`, { signal: AbortSignal.timeout(90000) });
  const j5 = await r5.json().catch(() => null);
  const logs5 = j5?.logs || [];
  const noTokenLine = logs5.find(l => l.includes('no febbox token'));
  ok('t5 aether sees the owner febbox token (no starved log)', !noTokenLine, noTokenLine || 'clean');
  ok('t5 aether leg ran (mapping/module/share lines present)', logs5.some(l => /mapping|module API|share|quality rows|fem/.test(l)), logs5.slice(0, 3).join(' | ').slice(0, 200));

  // ── t6: /stream regression — plain form still serves cards with subs ──
  const r6 = await fetch(`${BASE}/stream/movie/tt1375666.json`, { signal: AbortSignal.timeout(90000) });
  const j6 = await r6.json().catch(() => null);
  ok('t6 stream serves cards', (j6?.streams?.length || 0) > 0, `n=${j6?.streams?.length}`);
  ok('t6 cards carry subs with en-primary set', (j6?.streams || []).some(s => (s.subtitles || []).some(x => x.lang === 'en')));

  // ── t7: config-less /subtitles for a SERIES (sync chain type-agnostic) ──
  const r7 = await fetch(`${BASE}/subtitles/series/tt10919420:1:1.json`, { signal: AbortSignal.timeout(60000) });
  const j7 = await r7.json().catch(() => null);
  ok('t7 series picker non-empty', (j7?.subtitles?.length || 0) > 0, `n=${j7?.subtitles?.length}`);
} catch (e) {
  fail++;
  console.log('  ✗ e2e harness error:', e.message);
} finally {
  server.kill('SIGTERM');
}

writeFileSync('/tmp/task318_e2e.json', JSON.stringify({ pass, fail }, null, 2));
console.log(`\ntask318_e2e: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
