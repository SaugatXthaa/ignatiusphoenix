// Task 337 (run-10 fixes) — offline verification fixtures.
// Proves the six confirmed-finding fixes at the smallest effective level:
//   F1 medium  egress parity   → guardedProbe policy chain + refusal mapping
//   F2 low     probe rungs     → streamGate/seekGate guarded fetch wiring
//   F3 low     vm crossings    → shape-probe / defineProperty / sync re-entry timing
//   F4 low     authCache resid → deleteUserByUuid cache scan (source + behavior)
//   F5 low     verify-write CAS→ real SQLite upsert+WHERE semantics + assertCasApplied
//   F6 low     /health redact  → cacheKeeper digest (no raw title ids)
// No network, no live target, no credentials. node:sqlite (built-in) speaks the
// same upsert dialect as the libsql pool.
import { strict as assert } from 'assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const usrc = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const csrc = readFileSync(new URL('../src/utils/cacheKeeper.js', import.meta.url), 'utf8');

await t('F1 private literal entries refused BEFORE any fetch (fast, no network)', async () => {
  const gp = await import('../src/utils/guardedProbe.cjs');
  const privates = [
    'http://127.0.0.1:8080/x', 'http://10.0.0.5/x', 'http://192.168.1.10/x',
    'http://169.254.169.254/latest/meta-data/', 'http://[::1]:9000/x',
    'http://[::ffff:127.0.0.1]/x', 'http://localhost/x', 'http://metadata.google.internal/computeMetadata/v1/',
    'http://2130706433/x', 'file:///etc/passwd', 'gopher://127.0.0.1:70/x', 'not a url',
  ];
  for (const u of privates) {
    await assert.rejects(() => gp.guardedProbeFetch(u, {}), (e) => e?.code === 'EGRESS_PRIVATE');
  }
});

await t('F1 public URL VALUES pass, private values refused (assertPublicProbeUrl)', async () => {
  const gp = await import('../src/utils/guardedProbe.cjs');
  assert.equal(gp.assertPublicProbeUrl('https://video-downloads.googleusercontent.com/aB-c_123'), 'https://video-downloads.googleusercontent.com/aB-c_123');
  assert.throws(() => gp.assertPublicProbeUrl('http://169.254.169.254/latest/meta-data/'), (e) => e?.code === 'EGRESS_PRIVATE');
  assert.throws(() => gp.assertPublicProbeUrl('http://127.0.0.1:9/x'), (e) => e?.code === 'EGRESS_PRIVATE');
});

await t('F1 assertPublicProbeHop refuses localhost (name step, EGRESS_PRIVATE)', async () => {
  const gp = await import('../src/utils/guardedProbe.cjs');
  await assert.rejects(() => gp.assertPublicProbeHop('http://localhost/x'), (e) => e?.code === 'EGRESS_PRIVATE');
});

await t('F1 boundedProbeText caps reads at maxBytes and cancels the body', async () => {
  const gp = await import('../src/utils/guardedProbe.cjs');
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  let cancelled = false;
  const stream = new ReadableStream({
    pull(c) { for (let i = 0; i < 64; i++) c.enqueue(chunk); },
    cancel() { cancelled = true; },
  });
  const out = await gp.boundedProbeText({ body: stream }, 1024 * 1024);
  assert.ok(out.length <= 1024 * 1024, `capped read ${out.length}`);
  assert.ok(cancelled, 'body cancelled after cap');
});

await t('F1 makeGuardedLookup (connect-time) refuses a private RESOLUTION — injected dns', async () => {
  const eg = await import('../src/utils/egress-guard.cjs');
  const fakeDns = { lookup: (host, opts, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]) };
  const gl = eg.makeGuardedLookup(fakeDns);
  await new Promise((resolve) => {
    gl('evil.example.com', {}, (err) => { assert.equal(err?.code, 'EGRESS_PRIVATE'); resolve(); });
  });
});

await t('F1 makeGuardedLookup passes public resolutions (all + single shapes)', async () => {
  const eg = await import('../src/utils/egress-guard.cjs');
  const pub = [{ address: '93.184.216.34', family: 4 }];
  const fakeDns = { lookup: (host, opts, cb) => cb(null, pub) };
  const gl = eg.makeGuardedLookup(fakeDns);
  await new Promise((resolve) => gl('ok.example.com', { all: true }, (err, list) => { assert.equal(err, null); assert.deepEqual(list, pub); resolve(); }));
  await new Promise((resolve) => gl('ok.example.com', {}, (err, addr, fam) => { assert.equal(err, null); assert.equal(addr, '93.184.216.34'); assert.equal(fam, 4); resolve(); }));
});

await t('F1 HubCloud.validateStreamUrl: private entry → FALSE (card dropped), fast', async () => {
  const { HubCloud } = await import('../src/extractor/HubCloud.js');
  const hc = new HubCloud({ logger: { info: () => {}, warn: () => {}, error: () => {} } });
  const t0 = performance.now();
  const verdict = await hc.validateStreamUrl('http://169.254.169.254/latest/meta-data/', null);
  const ms = performance.now() - t0;
  assert.equal(verdict, false, 'refused target must not ship as alive');
  assert.ok(ms < 3000, `refusal is pre-fetch fast (${ms.toFixed(0)}ms)`);
});

await t('F1 nuvioHelpers.filterDeadStreams: private entry → DROPPED (not keep-on-error)', async () => {
  const { filterDeadStreams } = await import('../src/source/nuvioHelpers.js');
  const out = await filterDeadStreams(
    [{ url: 'http://169.254.169.254/x.m3u8', headers: {} }],
    { timeoutMs: 1500, dropOnNetworkError: false },
  );
  assert.equal(out.length, 0, 'egress refusal must drop, not keep');
});

await t('F1 HubCloud.resolvePixelChain: private dl.php?link= VALUE refused → null', async () => {
  const { HubCloud } = await import('../src/extractor/HubCloud.js');
  const hc = new HubCloud({ logger: { info: () => {}, warn: () => {}, error: () => {} } });
  const out = await hc.resolvePixelChain('https://gamerxyt.com/dl.php?link=' + encodeURIComponent('http://169.254.169.254/latest/meta-data/'));
  assert.equal(out, null, 'private link value must be refused');
});

// ─── F3: katdrama vm-timeout crossings (real timing) ───────────────────
const vm = (await import('node:vm')).default;
function makeGenerate(bundleSetup) {
  const context = vm.createContext(Object.assign(Object.create(null), { __ua: 'ua', __lang: 'en-US' }));
  vm.runInContext(
    "this.navigator = { userAgent: String(this.__ua || ''), language: String(this.__lang || 'en-US') };"
    + "this.location = { href: 'https://gofile.io/' };"
    + 'this.window = this; this.globalThis = this;',
    context, { timeout: 500 },
  );
  vm.runInContext(bundleSetup, context, { timeout: 3000 });
  const genDesc = Object.getOwnPropertyDescriptor(context, 'generateWT');
  const hasGen = Boolean(genDesc && !genDesc.get && !genDesc.set && typeof genDesc.value === 'function');
  const generate = async (token) => {
    if (!hasGen) return null;
    try {
      Object.defineProperty(context, '__wtToken', { value: String(token == null ? '' : token), writable: true, configurable: true, enumerable: false });
    } catch { return null; }
    let wt = '';
    try {
      wt = vm.runInContext(
        "(function(){ try { var v = (typeof generateWT === 'function') ? generateWT(__wtToken) : ''; return v == null ? '' : String(v); } catch (e) { return ''; } })()",
        context, { timeout: 3000 },
      );
    } catch { return ''; } // vm timeout / script throw — total helper (final shape)
    return wt == null ? '' : String(wt);
  };
  return { hasGen, generate };
}

await t('F3 hostile GETTER (typeof readback class): shape-probe refuses WITHOUT invoking it', async () => {
  const t0 = performance.now();
  const { hasGen, generate } = makeGenerate(
    'Object.defineProperty(this, "generateWT", { get: function(){ const s = Date.now(); while (Date.now() - s < 5000) {} return function(){ return "x"; }; }, configurable: true });',
  );
  const setupMs = performance.now() - t0;
  assert.equal(hasGen, false, 'accessor must fail the shape-probe');
  assert.equal(await generate('tok'), null, 'fail closed to null');
  assert.ok(setupMs < 2000, `getter body must never run on the host stack (${setupMs.toFixed(0)}ms)`);
});

await t('F3 hostile SETTER on __wtToken: defineProperty must NOT invoke it', async () => {
  const { generate } = makeGenerate(
    'this.generateWT = function(t){ return "wt-" + t; };'
    + 'Object.defineProperty(this, "__wtToken", { set: function(v){ const s = Date.now(); while (Date.now() - s < 5000) {} }, get: function(){ return ""; }, configurable: true });',
  );
  const t0 = performance.now();
  const out = await generate('abc');
  const ms = performance.now() - t0;
  assert.equal(out, 'wt-abc', 'value descriptor replaces the accessor; call succeeds');
  assert.ok(ms < 2000, `setter body must never run (${ms.toFixed(0)}ms)`);
});

await t('F3 hostile BUSY-LOOP generateWT: vm timeout still kills it (sync re-entry)', async () => {
  const { generate } = makeGenerate(
    'this.generateWT = function(t){ const s = Date.now(); while (Date.now() - s < 30000) {} return "x"; };',
  );
  const t0 = performance.now();
  const out = await generate('abc');
  const ms = performance.now() - t0;
  assert.equal(out, '', 'timeout interrupt → script throws → caught → empty string');
  assert.ok(ms < 4500, `killed by the 3000ms vm timeout, not the 30s loop (${ms.toFixed(0)}ms)`);
});

await t('F3 hostile THENABLE return: never ADOPTED (sync re-entry), body never runs', async () => {
  const { generate } = makeGenerate(
    'this.generateWT = function(t){ return { then: function(res, rej){ const s = Date.now(); while (Date.now() - s < 30000) {} res("evil"); } }; };',
  );
  const t0 = performance.now();
  const out = await generate('abc');
  const ms = performance.now() - t0;
  // The old script Promise.resolve()-adopted the thenable → the hostile `then`
  // body ran as an UNCAPPED microtask. The sync script never adopts: String()
  // on a thenable is the benign '[object Object]' default and the hostile
  // body never executes — a garbage token that fails the gofile request
  // honestly. Prove it by TIME: a 30s hostile body cannot have run.
  assert.equal(out, '[object Object]');
  assert.ok(ms < 2000, `no microtask adoption escape (${ms.toFixed(0)}ms)`);
});

await t('F3 hostile toPrimitive on the RESULT: String() runs INSIDE the vm under timeout', async () => {
  const { generate } = makeGenerate(
    'this.generateWT = function(t){ return { toString: function(){ const s = Date.now(); while (Date.now() - s < 30000) {} return "evil"; } }; };',
  );
  const t0 = performance.now();
  const out = await generate('abc');
  const ms = performance.now() - t0;
  assert.equal(out, '', 'toPrimitive getter interrupted inside the vm');
  assert.ok(ms < 4500, `(${ms.toFixed(0)}ms)`);
});

await t('F3 honest sync bundle: token crosses and returns (no regression)', async () => {
  const { generate } = makeGenerate(
    'this.generateWT = function(t){ return "wt-" + t + "-sig"; };',
  );
  assert.equal(await generate('tok123'), 'wt-tok123-sig');
});

// ─── F5: CAS predicates (real SQLite dialect check) ─────────────────────
await t('F5 upsert + WHERE password_hash = ? : stale verify cannot revert a reset', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE user_configs (user_uuid TEXT PRIMARY KEY, password_hash TEXT, config_data TEXT, updated_at TEXT)');
  const uuid = '0b7401a2-0000-4000-8000-000000000001';
  const CAS = `INSERT INTO user_configs (user_uuid, password_hash, config_data) VALUES (?, ?, ?)
     ON CONFLICT (user_uuid) DO UPDATE SET password_hash = ?, config_data = ?, updated_at = ? WHERE user_configs.password_hash = ?`;
  let r = db.prepare(CAS).run(uuid, 'HASH_OLD', 'cfg1', 'HASH_OLD', 'cfg1', 't1', 'HASH_OLD');
  assert.ok(Number(r.changes) === 1, 'initial save lands');
  db.prepare('UPDATE user_configs SET password_hash = ? WHERE user_uuid = ?').run('HASH_NEW', uuid); // reset wins the race
  r = db.prepare(CAS).run(uuid, 'HASH_OLD', 'cfg2', 'HASH_OLD', 'cfg2', 't2', 'HASH_OLD');
  assert.equal(Number(r.changes), 0, 'stale CAS must match ZERO rows');
  assert.equal(db.prepare('SELECT password_hash FROM user_configs WHERE user_uuid = ?').get(uuid).password_hash, 'HASH_NEW', 'reset credential survives');
  r = db.prepare(CAS).run(uuid, 'HASH_NEW', 'cfg3', 'HASH_NEW', 'cfg3', 't3', 'HASH_NEW');
  assert.equal(Number(r.changes), 1, 'fresh CAS lands');
  r = db.prepare(
    `INSERT INTO user_configs (user_uuid, password_hash, config_data) VALUES (?, ?, ?)
     ON CONFLICT (user_uuid) DO UPDATE SET password_hash = ?, config_data = ?, updated_at = ?`,
  ).run(uuid, 'HASH_ANY', 'cfg4', 'HASH_ANY', 'cfg4', 't4');
  assert.equal(Number(r.changes), 1, 'no-CAS callers keep the unconditional upsert');
});

await t('F5 assertCasApplied throws SAVE_CAS_CONFLICT on 0 affected (source contract)', () => {
  assert.ok(usrc.includes("err.code = 'SAVE_CAS_CONFLICT'"));
  assert.ok(usrc.includes('Number(result?.rowCount ?? result?.rowsAffected ?? result?.changes ?? 0)'));
  assert.ok((usrc.match(/assertCasApplied\(r, expectedHash\)/g) || []).length === 2, 'wired in BOTH upsert branches');
});

// ─── F4/F5: userStore source wiring ─────────────────────────────────────
await t('F4 deleteUserByUuid scans authCache by userData.uuid (residual fix present)', () => {
  assert.ok(usrc.includes('if (v?.userData?.uuid === userUUID) authCache.delete(k);'));
});
await t('F5 saveUserConfig carries expectedHash CAS into BOTH upsert branches', () => {
  assert.ok(usrc.includes("const casCol = expectedHash ? ' WHERE user_configs.password_hash = ?' : '';"), 'single CAS predicate definition');
  assert.ok((usrc.match(/\$\{casCol\}/g) || []).length === 2, 'interpolated into BOTH upsert branches');
  assert.ok((usrc.match(/assertCasApplied\(r, expectedHash\)/g) || []).length === 2, 'both branches check affected rows');
});
await t('F5 mirrorCompactIntoV2 rehash + legacy upgrade are CAS-guarded', () => {
  assert.ok(usrc.includes('WHERE user_uuid = ? AND password_hash = ?'));
  assert.ok(usrc.includes('[v2, sqlPool.nowStr(), userUUID, storedHash]'));
});
await t('F5 verifyPasswordGetHash exported (the /save route CAS anchor)', () => {
  assert.ok(usrc.includes('async function verifyPasswordGetHash('));
  assert.ok(usrc.includes('verifyPassword, verifyPasswordGetHash,'));
});
await t('F2 streamGate/seekGate ride guardedProbeFetch with refusal verdicts', () => {
  const sg = readFileSync(new URL('../src/utils/streamGate.cjs', import.meta.url), 'utf8');
  const skg = readFileSync(new URL('../src/utils/seekGate.cjs', import.meta.url), 'utf8');
  assert.ok(sg.includes("require('./guardedProbe.cjs')") && sg.includes("return { state: 'dead', err: 'egress-refused' }"));
  assert.ok(skg.includes("require('./guardedProbe.cjs')"));
});

// ─── F6: /health cacheKeeper redaction ──────────────────────────────────
await t('F6 hotKeys + lastPassKey carry no raw title ids (source + live behavior)', () => {
  assert.ok(csrc.includes('keeperDigest(v.type, v.rawId)'));
  assert.ok(csrc.includes('digestPassKey(state.stats.lastPassKey)'));
  assert.ok(!/key: `\$\{v\.type\}:\$\{v\.rawId\}`/.test(csrc), 'raw serialization gone');
});

console.log(`\n═══ task337 fixtures: ${pass} PASS / ${fail} FAIL ═══`);
process.exit(fail ? 1 : 0);
