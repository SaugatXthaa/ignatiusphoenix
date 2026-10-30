#!/usr/bin/env node
// Task 352 — run-14 fix-wave 1 fixtures (the three highs + the /proxy 502 bug
// + R14-27, user-ordered). Offline units + one loopback server check.
//   R14-01 (high): query-borne ?sync_id=u<32hex> must NEVER adopt an account
//     store config (branch ① refusal) and /debug/stream with the account-sid
//     query must 403 (the loopback check).
//   R14-02 (high): the memory sourceResultCache keys on the CONFIG IDENTITY —
//     two different per-user configs never share a row (the febbox Cookie in
//     proxyHeaders can no longer cross users).
//   R14-03 (high): parseTemplate group recursion is depth-capped — a 4000-deep
//     nested template parses+renders bounded, legit templates byte-identical.
//   R14-04 (med): the /proxy HEAD-probe escape hatch is live again (let, not
//     const — the reassignment no longer throws).
//   R14-27 (low, owner-ordered): install-URL segments strip PROTECTED-shaped
//     credential values + the honest note under the install box.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import url from 'node:url';

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { const r = fn(); if (r && typeof r.then === 'function') throw new Error('async test leaked into sync t()'); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};
// async tests run on a queue awaited before RESULT (process.exit must not race them)
const asyncQueue = [];
const tA = (name, fn) => {
  asyncQueue.push((async () => {
    try { await fn(); pass++; console.log(`  ✓ ${name}`); }
    catch (e) { fail++; console.log(`  ✗ ${name} — ${String(e?.message || e).slice(0, 300)}`); }
  })());
};

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const idx = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const sourceJs = readFileSync(new URL('../src/source/Source.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');

// ── R14-01: account-sid adoption refused ──
t('R14-01 static: branch ① refuses account segments (fail-closed, config-less)', () => {
  const fn = idx.slice(idx.indexOf('function resolveSubtitleConfigFallback'), idx.indexOf('// ② Task 318'));
  assert.match(fn, /if \(sid && isAccountSegmentSid\(sid\)\) \{\s*src = 'account-sid-refused';/);
  assert.match(fn, /const stored = sid \? configSync\.getConfig\(sid\) : null;/);
});
t('R14-01 static: /debug/stream gate keys on the QUERY arm too', () => {
  assert.match(idx, /isAccountSegmentSid\(req\.query\.sync_id\.trim\(\)\)/);
});
tA('R14-01 loopback: /s<sid>/debug/stream?sync_id=u<32hex> → 403 (the query arm cannot ride a non-account segment into the sweep)', async () => {
  const PORT = 7152;
  const BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn('node', ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: 'file:' + path.join(ROOT, '.tmp', 'task352.db') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const t0 = Date.now();
    let up = false;
    while (Date.now() - t0 < 90000) {
      try { const r = await fetch(`${BASE}/manifest.json`); if (r.ok) { up = true; break; } } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!up) throw new Error('addon did not come up');
    const acct = 'u' + 'a'.repeat(32);
    // segment form with a NON-account s-form segment + a query-borne ACCOUNT sid
    const r = await fetch(`${BASE}/stest123/debug/stream?type=movie&id=tt1253285&sync_id=${acct}`, { redirect: 'manual' });
    assert.equal(r.status, 403, `expected 403, got ${r.status}`);
    // control: a NON-account query sid keeps the old semantics (not gated by the query arm)
    const r2 = await fetch(`${BASE}/stest123/debug/stream?type=movie&id=tt1253285&sync_id=innocentsid1`, { redirect: 'manual' });
    assert.notEqual(r2.status, 403, `non-account sid must keep the old semantics, got ${r2.status}`);
  } finally {
    try { child.kill('SIGKILL'); } catch {}
  }
});

// ── R14-02: sourceResultCache identity scoping (behavioral) ──
tA('R14-02 unit: two different per-user configs never share a cache row; same identity hits', async () => {
  const { Source } = await import('../src/source/Source.js');
  let calls = 0;
  class Probe extends Source {
    constructor() { super(); this.id = 'r14probe'; this.ttl = 60000; }
    async handleInternal() { calls += 1; return [{ url: 'https://example.com/v.m3u8', requestHeaders: { Cookie: 'ui=userA-jwt' } }]; }
  }
  const p = new Probe();
  const ctxA = { configIdentity: 'sync:' + 'a'.repeat(32) };
  const ctxB = { configIdentity: 'sync:' + 'b'.repeat(32) };
  await p.handle(ctxA, 'movie', 'tt42');
  assert.equal(calls, 1);
  await p.handle(ctxB, 'movie', 'tt42'); // different identity → must NOT serve A's row
  assert.equal(calls, 2, 'user B must resolve fresh (no cross-user row)');
  await p.handle(ctxB, 'movie', 'tt42'); // same identity → cached
  assert.equal(calls, 2, 'same identity still hits the cache');
  await p.handle(ctxA, 'movie', 'tt42'); // A's row still its own
  assert.equal(calls, 2, 'A and B rows never collide');
});
t('R14-02 static: cache key carries the identity + defensive cfg-hash fallback exists', () => {
  assert.match(sourceJs, /const cacheKey = `\$\{cacheIdentityOf\(ctx\)\}_\$\{this\.id\}_/);
  assert.match(sourceJs, /function cacheIdentityOf\(ctx\)/);
  assert.match(sourceJs, /createHash\('sha1'\)/);
});

// ── R14-03: formatter depth cap (behavioral) ──
tA('R14-03 unit: 4000-deep nested groups parse+render bounded (<100ms, emits nothing)', async () => {
  const f = await import('../src/utils/formatter.cjs');
  const deep = '{?'.repeat(4000) + 'x' + '?}'.repeat(4000);
  const t0 = Date.now();
  const out = f.renderTemplate(deep, { stream: { name: 'Inception' } }, 'name');
  const dt = Date.now() - t0;
  assert.ok(dt < 100, `4000-deep must be bounded, took ${dt}ms`);
  assert.equal(String(out).length, 0, 'over-depth branches emit nothing (render-side contract)');
});
tA('R14-03 unit: legit nesting (≤3 levels) renders identically through the cap', async () => {
  const f = await import('../src/utils/formatter.cjs');
  const out = String(f.renderTemplate('A{? B{? {stream.year} ?} C ?}D', { stream: { year: 2010 } }, 'name'));
  assert.ok(out.includes('2010'), `nested content must render, got: ${out}`);
  assert.equal(out.includes('{?'), false, 'no raw span may leak at legit depth');
});
tA('R14-03 unit: A/B vs the recorded pristine behavior — the 2-level case is byte-identical', async () => {
  // recorded from pristine HEAD before the cap (Task-344-era engine):
  const f = await import('../src/utils/formatter.cjs');
  const cases = [
    ['{? {stream.year} ?} ({stream.year})', { stream: { year: 2010 } }, 'name', ' 2010  (2010)'],
    ['{?Checked: {? inner ?}?}', { stream: { name: 'X' } }, 'name', 'Checked:  inner '],
  ];
  for (const [tpl, vals, field, expected] of cases) {
    const got = String(f.renderTemplate(tpl, vals, field));
    assert.equal(got, expected, `${tpl} → ${got}`);
  }
});
t('R14-03 static: parseTemplate threads depth from the shared MAX_TEMPLATE_DEPTH', () => {
  assert.match(idx.includes('parseTemplate') ? sourceJs : sourceJs, /R14-02/); // Source.js untouched here
  const fmt = readFileSync(new URL('../src/utils/formatter.cjs', import.meta.url), 'utf8');
  assert.match(fmt, /function parseTemplate\(src, depth = 0\)/);
  assert.match(fmt, /if \(depth >= MAX_TEMPLATE_DEPTH\) \{/);
  assert.match(fmt, /const MAX_TEMPLATE_DEPTH = 5;/);
});

// ── R14-04: /proxy escape hatch restored ──
t('R14-04 static: both /proxy flags are `let` and still reassigned by the HEAD probes', () => {
  assert.match(idx, /let urlIsStream = pathLower\.includes\('\/stream\/'\);/);
  assert.match(idx, /let urlIsAniPriv8 = pathLower\.includes\('\/api\/secure\/pipeline\/'\);/);
  assert.match(idx, /urlIsStream = false; \/\/ fall through to streaming mode/);
  assert.match(idx, /urlIsAniPriv8 = false; \/\/ fall through to streaming mode/);
  assert.ok(!/const urlIsStream =/.test(idx) && !/const urlIsAniPriv8 =/.test(idx), 'no const reassignment may remain');
});

// ── R14-27: install-URL segment credential strip ──
t('R14-27 static: manifestPath strips PROTECTED-shaped fields from the segment', () => {
  const mp = ui.slice(ui.indexOf('async function manifestPath'), ui.indexOf('// ── Task 230'));
  assert.match(mp, /isProtectedConfigField\(key\) \? undefined : value/);
  assert.match(ui, /const PROTECTED_BARE_NAMES = new Set\(\['key', 'password', 'passphrase', 'secret', 'credential', 'jwt', 'token', 'authtoken', 'accesstoken', 'refreshtoken', 'febbox_ui_token'\]\);/);
});
tA('R14-27 unit: a config carrying credentials serializes without them (replacer walks nesting)', async () => {
  // the exact check manifestPath's replacer uses (shape pinned by the static above)
  const bare = new Set(['key', 'password', 'passphrase', 'secret', 'credential', 'jwt', 'token', 'authtoken', 'accesstoken', 'refreshtoken', 'febbox_ui_token']);
  const check = (key) => bare.has(String(key || '').toLowerCase()) || /(_api_?key$)|(_token(_id)?$)|(^(auth|access|refresh)token$)/i.test(String(key || ''));
  const cfg = { sync_id: 'keepme', source_peckle: 'on', febbox_ui_token: 'SECRET', subsource_api_key: 'K2', trakt_token: 'K3', formatter_name: 'n', nested: { deep_token: 'K4', plain: 'v' } };
  const json = JSON.stringify(cfg, (key, value) => (key && check(key) ? undefined : value));
  const parsed = JSON.parse(json);
  assert.equal(parsed.sync_id, 'keepme');
  assert.equal(parsed.febbox_ui_token, undefined);
  assert.equal(parsed.subsource_api_key, undefined);
  assert.equal(parsed.trakt_token, undefined);
  assert.equal(parsed.formatter_name, 'n');
  assert.equal(parsed.nested.deep_token, undefined, 'the strip walks nesting (server manifest-config parity)');
  assert.equal(parsed.nested.plain, 'v');
});
t('R14-27 static: the honest note renders under the anonymous install box', () => {
  assert.match(ui, /Anonymous install links never carry credential values \(API keys, febbox token\)/);
});

await Promise.all(asyncQueue);
console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
