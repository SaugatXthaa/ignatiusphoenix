// scripts/task394_security_unit.cjs — SECURITY-001..005 unit suite.
// Pure-function harness: egress-guard hostname/URL matrix, decodeSegment
// inflate caps (config-segment bomb), sync-id normalisation. No server, no
// network. Run: node scripts/task394_security_unit.cjs

'use strict';

const assert = require('assert');
const zlib = require('zlib');

const guard = require('../src/utils/egressGuard.cjs');
const addonConfig = require('../src/utils/addonConfig.cjs');
const configSync = require('../src/utils/configSync.cjs');

let pass = 0;
let fail = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    fail++;
    failures.push({ name, error: e?.message || String(e) });
    console.log(`FAIL  ${name} — ${e?.message || e}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    fail++;
    failures.push({ name, error: e?.message || String(e) });
    console.log(`FAIL  ${name} — ${e?.message || e}`);
  }
}

// ── SECURITY-001: hostname classification matrix ──────────────────────────
console.log('\n[1] isPrivateHostname matrix');
const PRIVATE = [
  'localhost', 'a.localhost', 'sub.foo.localhost',
  '127.0.0.1', '127.8.8.8', '10.0.0.1', '10.255.255.255',
  '172.16.0.1', '172.31.255.255', '192.168.1.1',
  '169.254.169.254', '100.64.0.1', '100.127.255.255',
  '0.0.0.0', '224.0.0.1', '240.0.0.1',
  '::1', '[::1]', 'fe80::1', 'fc00::1', 'fd12:3456::1',
  '::ffff:10.0.0.1', '[::ffff:127.0.0.1]',
  'metadata.google.internal', 'instance-data', 'x.compute.internal',
  'foo.internal', 'foo.local', '',
];
for (const h of PRIVATE) {
  check(`private: ${JSON.stringify(h)}`, () => assert.strictEqual(guard.isPrivateHostname(h), true, `expected private: ${h}`));
}
const PUBLIC = ['8.8.8.8', '1.1.1.1', '149.202.88.87', 'example.com', 'cdn.example.co.uk'];
for (const h of PUBLIC) {
  check(`public:  ${JSON.stringify(h)}`, () => assert.strictEqual(guard.isPrivateHostname(h), false, `expected public: ${h}`));
}

// IPv4-mapped IPv6 variants
check('ipv6 mapped private (::ffff:192.168.0.9)', () => assert.strictEqual(guard._internals.ipv6IsPrivate('::ffff:192.168.0.9'), true));
check('ipv6 mapped public  (::ffff:8.8.8.8)', () => assert.strictEqual(guard._internals.ipv6IsPrivate('::ffff:8.8.8.8'), false));
check('ipv4 172.32 is public', () => assert.strictEqual(guard._internals.ipv4IsPrivate('172.32.0.1'), false));
check('ipv4 172.15 is public', () => assert.strictEqual(guard._internals.ipv4IsPrivate('172.15.255.255'), false));

// ── assertPublicHttpUrl: scheme + private rejection ───────────────────────
console.log('\n[2] assertPublicHttpUrl rejections (no network touched)');
const REJECT = [
  'file:///etc/passwd',
  'ftp://example.com/x',
  'about:blank',
  'http://localhost/health',
  'http://127.0.0.1:7000/health',
  'http://[::1]/health',
  'http://169.254.169.254/latest/meta-data/',
  'http://192.168.1.1/router',
  'https://10.9.8.7/internal',
  'gopher://127.0.0.1:70/',
];
for (const u of REJECT) {
  checkAsync(`reject: ${u}`, async () => {
    let threw = null;
    try { await guard.assertPublicHttpUrl(u); } catch (e) { threw = e; }
    assert.ok(threw, `expected throw for ${u}`);
    assert.ok(/egress-guard/.test(threw.message), `expected egress-guard message, got: ${threw.message}`);
  });
}
checkAsync('accept: https://example.com (parses; DNS may fail offline but never private-classifies)', async () => {
  // Do not require DNS success (offline sandbox) — only assert that a PRIVATE
  // verdict is never returned for a public hostname.
  let threw = null;
  try { await guard.assertPublicHttpUrl('https://example.com'); } catch (e) { threw = e; }
  if (threw) assert.ok(!/private destination/.test(threw.message), `public host must not be classed private: ${threw.message}`);
});

// ── SECURITY-003: curl argv separator (source-level) ──────────────────────
console.log('\n[3] reanime curl argv separator');
const fs = require('fs');
const indexSrc = fs.readFileSync(require('path').join(__dirname, '..', 'src', 'index.js'), 'utf8');
check("curl args contain '--' before the URL", () => {
  const m = indexSrc.match(/const curlArgs = \[[\s\S]*?\]/);
  assert.ok(m, 'curlArgs block found');
  assert.ok(/'--',/.test(m[0]), `-- separator missing in curlArgs:\n${m[0]}`);
  assert.ok(!/\brawUrl,/.test(m[0]), 'raw curl string must not be passed directly');
});
check('reanime route calls assertPublicHttpUrl', () => {
  const reanime = indexSrc.slice(indexSrc.indexOf("/reanime-proxy/*"), indexSrc.indexOf("/reanime-proxy/*") + 3000);
  assert.ok(reanime.includes('assertPublicHttpUrl'), 'guard missing on /reanime-proxy');});

// ── SECURITY-004: decodeSegment inflate cap (config-segment bomb) ─────────
console.log('\n[4] decodeSegment inflate cap');
check('valid z-segment roundtrip', () => {
  const cfg = { source_cinewave: 'on', res_1080: 'on', formatter_name: '{stream.provider}' };
  const seg = 'z' + zlib.deflateRawSync(Buffer.from(JSON.stringify(cfg)), { level: 9 }).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_');
  const out = addonConfig.decodeSegment(seg);
  assert.deepStrictEqual(out, cfg);
});
check('valid h-segment roundtrip', () => {
  const cfg = { res_2160: 'on' };
  const seg = 'h' + zlib.deflateRawSync(Buffer.from(JSON.stringify(cfg)), { level: 9 }).toString('hex');
  const out = addonConfig.decodeSegment(seg);
  assert.deepStrictEqual(out, cfg);
});
check('z-bomb (8MB of zeros in ~8KB) returns null — no throw, no OOM', () => {
  const bomb = 'z' + zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_');
  const out = addonConfig.decodeSegment(bomb);
  assert.strictEqual(out, null, 'bomb segment must decode to null');
});
check('h-bomb returns null', () => {
  const bomb = 'h' + zlib.deflateRawSync(Buffer.alloc(8 * 1024 * 1024)).toString('hex');
  assert.strictEqual(addonConfig.decodeSegment(bomb), null);
});
check('junk segments return null', () => {
  assert.strictEqual(addonConfig.decodeSegment('zzzz'), null);
  assert.strictEqual(addonConfig.decodeSegment('hxyz'), null);
  assert.strictEqual(addonConfig.decodeSegment('%'), null);
  assert.strictEqual(addonConfig.decodeSegment(''), null);
  assert.strictEqual(addonConfig.decodeSegment(null), null);
});

// ── sync store semantics unchanged (contract guard) ───────────────────────
console.log('\n[5] configSync semantics (store > bootstrap contract intact)');
check('normaliseSid accepts 4-48 [A-Za-z0-9_-]', () => {
  assert.strictEqual(configSync.normaliseSid('abc12'), 'abc12');
  assert.strictEqual(configSync.normaliseSid('a'), null);
  assert.strictEqual(configSync.normaliseSid('bad id!'), null);
});
check('setConfig/getConfig roundtrip + replace semantics', () => {
  const sid = 'task394test1';
  const a = configSync.setConfig(sid, { source_cinewave: 'on' });
  assert.strictEqual(a.ok, true);
  assert.deepStrictEqual(configSync.getConfig(sid), { source_cinewave: 'on' });
  // Task 133: replace, never merge
  configSync.setConfig(sid, { res_1080: 'on' });
  assert.deepStrictEqual(configSync.getConfig(sid), { res_1080: 'on' });
  assert.strictEqual(configSync.setConfig(sid, 'not-an-object').ok, false);
  assert.strictEqual(configSync.setConfig('bad id!', {}).ok, false);
  const big = { x: 'y'.repeat(64 * 1024 + 10) };
  assert.strictEqual(configSync.setConfig('task394test2', big).ok, false, '64KB cap enforced');
});

// ── guardedFetch rejects private destinations pre-connect ─────────────────
console.log('\n[6] guardedFetch pre-connect rejection');
checkAsync('guardedFetch(http://127.0.0.1:9/) rejects before any connect', async () => {
  let threw = null;
  try { await guard.guardedFetch('http://127.0.0.1:9/health'); } catch (e) { threw = e; }
  assert.ok(threw && /egress-guard/.test(threw.message), `expected egress-guard throw, got ${threw}`);
});

(async () => {
  console.log(`\ntask394_security_unit: ${pass} passed, ${fail} failed`);
  if (fail) {
    console.log(JSON.stringify(failures, null, 2));
    process.exit(1);
  }
})().catch((e) => { console.error('harness error', e); process.exit(1); });
