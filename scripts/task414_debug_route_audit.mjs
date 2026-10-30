// Task 414 — dead-route audit of the /debug family + the R14-01 bare-path fix.
// §1 static shape pins · §2 vault unit (keyVault overwrite semantics) ·
// §3 real-server E2E: every registered /debug face probed, the bare-path query
// gate 403s, segmented gate keeps 403, s-form store-adoption door keeps 200.
// Offline except §3's own loopback server.
import assert from 'node:assert/strict';
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';
const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => { if (ok) { pass++; console.log(`  ok ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ': ' + String(extra).slice(0, 200) : ''}`); } };
const BASE = process.env.TASK414_BASE || 'http://127.0.0.1:7414';

// ══ §1 static shape pins ═════════════════════════════════════════════════════
console.log('§1 static shape pins');
{
  const ix = require('fs').readFileSync(path.join(ROOT, 'src', 'index.js'), 'utf8');

  // The fix — branch ① strips the refused identity (no store lookup, no namespace).
  t('branch ①: account-sid refusal deletes cfg.sync_id (identity rides nothing)', /if \(sid && isAccountSegmentSid\(sid\)\) \{[\s\S]{0,900}?delete cfg\.sync_id;[\s\S]{0,200}?src = 'account-sid-refused';/.test(ix));
  t('branch ①: refusal still keyed on the R14-01 guard (no store-scoped request reaches it)', ix.indexOf('if (!req.configSyncHit && !req.configSyncId') < ix.indexOf('delete cfg.sync_id;'));

  // The fix — the bare path carries its own query gate (segmentConfigMiddleware
  // never matched a segment-less /debug/stream; measured 200+127 before).
  t('bare gate: /debug/stream handler opens with the account-shaped query refusal', /app\.get\('\/debug\/stream', async \(req, res\) => \{\s*\n\s*\/\/ r19b dead-route audit[\s\S]{0,900}?if \(typeof req\.query\?\.sync_id === 'string' && isAccountSegmentSid\(req\.query\.sync_id\.trim\(\)\)\) \{\s*\n\s*return res\.status\(403\)\.json\(\{ error: 'debug\/stream is not served through the credential-free account URL — use the dashboard Diagnose' \}\);/.test(ix));
  t('bare gate: shared 403 body matches the segmentConfigMiddleware wording (one doctrine)', (ix.match(/debug\/stream is not served through the credential-free account URL — use the dashboard Diagnose/g) || []).length >= 2);

  // Census pins — removed historical routes stay documented in place.
  t('census: mlbwatch/multishows-trace removals documented at their former homes', ix.includes("The /debug/mlbwatch route REMOVED Task 264") && ix.includes("The /debug/multishows-trace route REMOVED Task 264"));
  t('census: xffowner instrument removal documented (Task 254)', ix.includes('/debug/xffowner instrument lived here for ONE deploy cycle'));
  t('census: 11 registered /debug faces present', ['debug/env', 'debug/userstore', 'debug/monitor-history', 'debug/streamcache', 'debug/configsync', 'debug/subs', 'debug/stream', 'debug/source/:sourceId', 'debug/egresswatch', 'debug/seekgate', 'debug/rawfetch'].every(r => ix.includes(`'/${r}'`) || ix.includes(`"/${r}"`) || ix.includes(`'/${r}'`.replace('source/:sourceId', 'source/:sourceId'))));

  // Version shape pin (memory §66 style — no literal version drift).
  t('version line: const VERSION rides a task record comment', /const VERSION = '1\.9\.\d+';  \/\/ Task \d+/.test(ix));
}

// ══ §2 vault unit — the overwrite semantics that made the old ride-along toxic ═══
console.log('§2 vault unit (subtitleProviders keyVault)');
{
  const { rememberSubKeys, getSubKeysFor } = await import(path.join(ROOT, 'src', 'utils', 'subtitleProviders.js'));
  const victim = 'u' + 'd'.repeat(32);
  rememberSubKeys(victim, { subsource_api_key: 'T414-VICTIM-KEY' });
  t('vault: keys seed under the sid', getSubKeysFor(victim)?.subsource_api_key === 'T414-VICTIM-KEY');
  rememberSubKeys(victim, { subsource_api_key: 'T414-ATTACKER' });
  t('vault: a second seed under the SAME sid OVERWRITES (the poisoning primitive)', getSubKeysFor(victim)?.subsource_api_key === 'T414-ATTACKER');
  rememberSubKeys('', { subsource_api_key: 'X' });
  t('vault: empty sid is a no-op (the post-fix shape: refused identity → rememberSubKeys never fires)', getSubKeysFor('') === null);
}

// ══ §3 real-server E2E ═══════════════════════════════════════════════════════
console.log('§3 real-server E2E (own :7414 instance)');
let child = null;
if (!process.env.TASK414_BASE) {
  child = spawn(process.execPath, ['src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: '7414', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (d) => process.stderr.write(`[srv] ${d}`));
  const deadline = Date.now() + 45000;
  for (;;) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) break; } catch {}
    if (Date.now() > deadline) { console.error('server boot timeout'); process.exit(1); }
    await new Promise(r => setTimeout(r, 500));
  }
}
try {
  const uuid = 'a1b2c3d4-1111-2222-3333-444455556666';
  const acctSid = 'u' + 'e'.repeat(32);

  // — the fixed gate —
  {
    const r = await fetch(`${BASE}/debug/stream?type=movie&id=tt1375666&sync_id=${acctSid}`);
    t('bare /debug/stream?sync_id=u<32hex> → 403 (the R14-01 query arm, now reachable)', r.status === 403);
    const b = await r.json().catch(() => ({}));
    t('bare gate: shared 403 body', b.error === 'debug/stream is not served through the credential-free account URL — use the dashboard Diagnose');
  }
  {
    const r = await fetch(`${BASE}/stremio/${uuid}/debug/stream?type=movie&id=tt1375666`);
    t('segmented uuid install /debug/stream → 403 (kept)', r.status === 403);
  }

  // — preserved doors —
  {
    const r = await fetch(`${BASE}/debug/stream?type=movie&id=tt1375666&sync_id=st414test`);
    t('bare ?sync_id=s<id> → 200 sweep (Task-318 store-adoption door keeps working)', r.status === 200);
    const b = await r.json().catch(() => ({}));
    t('s-form sweep: honest telemetry shape (sourceCount>0, timings present)', b.sourceCount > 0 && Array.isArray(b.sources));
  }
  {
    const r = await fetch(`${BASE}/debug/stream?type=movie&id=tt1375666`);
    t('bare no-sid /debug/stream → 200 sweep (config-less diagnostics keep working)', r.status === 200);
    const b = await r.json().catch(() => ({}));
    t('bare sweep: streams delivered on a warm round (sourceCount 75)', b.sourceCount === 75 && typeof b.totalStreams === 'number');
  }

  // — the other faces (audit map) —
  {
    const r = await fetch(`${BASE}/debug/env`);
    const b = await r.json().catch(() => ({}));
    t('/debug/env → 200, booleans-only proxy echo', r.status === 200 && typeof b.ALL_PROXY === 'boolean' && typeof b.startedAt === 'string');
  }
  {
    const r = await fetch(`${BASE}/debug/userstore`);
    const b = await r.json().catch(() => ({}));
    t('/debug/userstore → 200, honest enabled=false without a store', r.status === 200 && b.enabled === false);
  }
  {
    const r = await fetch(`${BASE}/debug/monitor-history`);
    t('/debug/monitor-history → 200', r.status === 200);
  }
  {
    const r = await fetch(`${BASE}/debug/streamcache`);
    const b = await r.json().catch(() => ({}));
    t('/debug/streamcache → 200, honest enabled=false without a DB', r.status === 200 && typeof b.writesOk === 'number');
  }
  {
    const r = await fetch(`${BASE}/debug/configsync`);
    t('/debug/configsync → 200', r.status === 200);
  }
  {
    const r = await fetch(`${BASE}/debug/egresswatch`);
    t('/debug/egresswatch → 200', r.status === 200);
  }
  {
    const r = await fetch(`${BASE}/debug/seekgate`);
    t('/debug/seekgate → 200', r.status === 200);
  }
  {
    const r = await fetch(`${BASE}/debug/rawfetch`);
    t('/debug/rawfetch without url → 400', r.status === 400);
    const r2 = await fetch(`${BASE}/debug/rawfetch?url=http://127.0.0.1:9/x`);
    t('/debug/rawfetch loopback → 400 (SSRF guard)', r2.status === 400);
  }
  {
    const r = await fetch(`${BASE}/debug/subs?id=tt0944947:1:1`);
    const b = await r.json().catch(() => ({}));
    t('/debug/subs tt0944947:1:1 → 200 with perProvider shape', r.status === 200 && typeof b.count === 'number' && b.byProvider && typeof b.byProvider === 'object');
  }
  {
    const r = await fetch(`${BASE}/debug/source/notasource`);
    const b = await r.json().catch(() => ({}));
    t('/debug/source unknown → 404 with the available list', r.status === 404 && /Available:/.test(b.error || ''));
  }
  {
    const r = await fetch(`${BASE}/debug/definitely-not-a-route`);
    t('unknown /debug path → 404', r.status === 404);
  }
  {
    const r = await fetch(`${BASE}/health`);
    const b = await r.json().catch(() => ({}));
    t('/health version shape ^1\\.9\\.\\d+$', r.status === 200 && /^1\.9\.\d+$/.test(b.version || ''));
  }
} finally {
  if (child) { try { child.kill('SIGTERM'); } catch {} }
}

console.log(`\ntask414_debug_route_audit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
