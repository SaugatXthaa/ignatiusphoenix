// Task 339 (vidsrc wasm vendoring consideration) — offline verification fixtures.
// The user ask: "consider vendoring the vidsrc wasm (pin bar arms automatically)".
// MEASURED VERDICT (prod, 2026-10-25): the vidsrc family rotates the decoder
// module PER DECRYPT WINDOW — two prod windows minutes apart served different
// bytes and BOTH decrypted 3 streams:
//   window A: 6998B sha384 40683dd5222e3dbdf20b568a3730b1e851f34f05dcf8e2512b016d58aeb903eea404c083499ce2854d0b2a82add090f5
//             (url https://data.vidsrc.sh/wasm.php?w=5976253&_=1792876063 — also captured
//              byte-identical from the sandbox egress via Cloudflare: cross-egress match)
//   window B: 6968B sha384 bd24e75ba28ec1df1dfca1bfde829a2cc60e6c2f5474549aede35a8e9f3d3c2fd68a1b6dfa1617b4153f3678200a62d3
// A committed wasm.sha384 would therefore fail-close every later window —
// the pin stays DELIBERATELY UNARMED (see vidsrcWasm.cjs header). These
// fixtures enshrine that measurement and the shipped alternative bar:
//   V① rotation tolerance — two contract-valid "window" modules, different
//      bytes, both decrypt through the worker (the shipped bar holds);
//   V② the measured-pin failure — pin armed with window-A's hash REFUSES
//      window-B's valid module (exactly what killed the naive vendor);
//   V③ observability — both consumers log sha384/bytes/url/pin-state and the
//      helpers behave (pin status honest in both states);
//   V④ pin mechanics — sha384Hex matches node:crypto; wasmPinStatus reads the
//      vendor file it points at.
// No external network: loopback + hand-assembled wasm modules only.
import { strict as assert } from 'assert';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const vsrc = readFileSync(new URL('../src/extractor/VidSrcMe.js', import.meta.url), 'utf8');
const isrc = readFileSync(new URL('../src/source/IMDBPlay.js', import.meta.url), 'utf8');
const wsrc = readFileSync(new URL('../src/utils/vidsrcWasm.cjs', import.meta.url), 'utf8');

// Synthetic contract module (alloc=identity, decrypt returns len+12; the
// worker then reads the plaintext written after the 12-byte nonce) — the
// task338 honestWasm builder, plus a custom "window" section so two window
// modules have DIFFERENT bytes while staying contract-valid. Custom sections
// are ignorable metadata: same exports, same behavior, different hash —
// precisely the vidsrc rotation shape, in miniature.
function contractWasm(windowTag) {
  const tag = Buffer.from(windowTag, 'utf8');
  const name = Buffer.from([0x06, 0x77, 0x69, 0x6e, 0x64, 0x6f, 0x77]); // "window"
  const custom = Buffer.concat([
    Buffer.from([0x00]),                 // custom section id
    Buffer.from([name.length + tag.length]), // section size = contents (name incl. len byte + tag); tags stay < 110B so 1 LEB128 byte suffices
    name, tag,
  ]);
  return Buffer.concat([
    Buffer.from([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      0x01, 0x0c, 0x02, 0x60, 0x01, 0x7f, 0x01, 0x7f, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, // types
      0x03, 0x03, 0x02, 0x00, 0x01,                                             // funcs
      0x05, 0x03, 0x01, 0x00, 0x01,                                             // memory min 1
      0x07, 0x1c, 0x03, 0x06, 0x6d, 0x65, 0x6d, 0x6f, 0x72, 0x79, 0x02, 0x00,   // "memory"
      0x05, 0x61, 0x6c, 0x6c, 0x6f, 0x63, 0x00, 0x00,                           // "alloc"
      0x07, 0x64, 0x65, 0x63, 0x72, 0x79, 0x70, 0x74, 0x00, 0x01,               // "decrypt"
      0x0a, 0x0e, 0x02, 0x04, 0x00, 0x20, 0x00, 0x0b, 0x07, 0x00, 0x20, 0x01, 0x41, 0x0c, 0x6b, 0x0b, // code
    ]),
    custom,
  ]);
}

const VENDOR_DIR = new URL('../src/vendor/vidsrc/', import.meta.url);
const VENDOR_FILE = new URL('../src/vendor/vidsrc/wasm.sha384', import.meta.url);
// Safety: these fixtures toggle the pin by writing/removing the vendor file.
// If a REAL pin ever ships (multi-window-stable module), refuse to run rather
// than clobber it — the operator must opt out of V② explicitly.
const REAL_PIN = existsSync(VENDOR_FILE) ? readFileSync(VENDOR_FILE, 'utf8').trim() : null;

async function withPin(hashHex, fn) {
  mkdirSync(VENDOR_DIR, { recursive: true });
  writeFileSync(VENDOR_FILE, hashHex + '\n');
  try { await fn(); } finally {
    rmSync(VENDOR_FILE, { force: true });
    try { rmSync(VENDOR_DIR, { recursive: true, force: true }); } catch {}
  }
}

// ─── V① rotation tolerance: the shipped bar survives window rotation ─────────
await t('V① two contract-valid window modules (different bytes) both decrypt through the worker', async () => {
  const { decryptStreamUrlsInWorker } = await import('../src/utils/vidsrcWasm.cjs');
  const plain = Buffer.from('https://w-a.test/x.m3u8\nhttps://w-a.test/y.m3u8', 'utf8');
  const enc = Buffer.concat([Buffer.alloc(12, 0x07), plain]); // nonce(12) || body
  const modA = contractWasm('window-A-6998B-class');
  const modB = contractWasm('window-B-6968B-class');
  assert.notEqual(createHash('sha384').update(modA).digest('hex'), createHash('sha384').update(modB).digest('hex'), 'window modules differ in bytes');
  const urlsA = await decryptStreamUrlsInWorker(modA, enc, { timeoutMs: 5000 });
  const urlsB = await decryptStreamUrlsInWorker(modB, enc, { timeoutMs: 5000 });
  assert.deepEqual(urlsA, ['https://w-a.test/x.m3u8', 'https://w-a.test/y.m3u8'], 'window-A module decrypts');
  assert.deepEqual(urlsB, ['https://w-a.test/x.m3u8', 'https://w-a.test/y.m3u8'], 'window-B module decrypts identically');
});

// ─── V② the measured-pin failure: a static hash-pin kills rotating windows ───
await t('V② pin armed with window-A hash REFUSES window-B module (fail-closed pre-thread) — the measured vendor kill', async () => {
  assert.ok(!REAL_PIN, 'a real pin is committed — V② would clobber it; pin must stay unarmed for this rotating upstream (see vidsrcWasm.cjs header)');
  const { decryptStreamUrlsInWorker } = await import('../src/utils/vidsrcWasm.cjs');
  const enc = Buffer.concat([Buffer.alloc(12, 0x07), Buffer.from('https://w-b.test/x.m3u8', 'utf8')]);
  const modA = contractWasm('window-A-6998B-class');
  const modB = contractWasm('window-B-6968B-class');
  const hashA = createHash('sha384').update(modA).digest('hex');
  await withPin(hashA, async () => {
    const refused = await decryptStreamUrlsInWorker(modB, enc, { timeoutMs: 5000 });
    assert.deepEqual(refused, [], 'window-B module refused under a window-A pin (honest []) — naive vendoring kills the source');
    const accepted = await decryptStreamUrlsInWorker(modA, enc, { timeoutMs: 5000 });
    assert.deepEqual(accepted, ['https://w-b.test/x.m3u8'], 'pinned window still decrypts');
  });
  assert.ok(!existsSync(VENDOR_FILE), 'vendor scratch cleaned up (pin back to absent)');
});

// ─── V③ observability: the debug trace records which module ran + pin state ──
await t('V③ VidSrcMe+IMDBPlay log wasm sha384/bytes/url/pin-state (source)', async () => {
  assert.match(vsrc, /wasm sha384=\$\{sha384Hex\(wasmBytes\)\} bytes=\$\{wasmBytes\.length\} url=/, 'VidSrcMe observability line');
  assert.match(vsrc, /pin=\$\{wasmPinStatus\(\)\.armed \? 'ARMED' : 'off'\}/, 'VidSrcMe pin-state in the line');
  assert.match(isrc, /wasm sha384=\$\{sha384Hex\(wasmBytes\)\} bytes=\$\{wasmBytes\.length\} url=/, 'IMDBPlay observability line');
  assert.match(isrc, /pin=\$\{wasmPinStatus\(\)\.armed \? 'ARMED' : 'off'\}/, 'IMDBPlay pin-state in the line');
  assert.match(wsrc, /function sha384Hex\(/, 'helper exported: sha384Hex');
  assert.match(wsrc, /function wasmPinStatus\(/, 'helper exported: wasmPinStatus');
  assert.match(wsrc, /module\.exports = \{ decryptStreamUrlsInWorker, checkVendorPin, sha384Hex, wasmPinStatus \}/, 'both helpers on module.exports');
});

await t('V③ wasmPinStatus is honest in BOTH states (absent → off, temp pin → armed with expected)', async () => {
  const { wasmPinStatus } = await import('../src/utils/vidsrcWasm.cjs');
  if (REAL_PIN) {
    const s = wasmPinStatus();
    assert.equal(s.armed, true, 'committed pin reported armed');
    assert.equal(s.expected, REAL_PIN, 'expected hash == committed pin');
    return;
  }
  assert.deepEqual(wasmPinStatus(), { armed: false, expected: null }, 'no pin file → off');
  const probe = contractWasm('status-probe');
  const hash = createHash('sha384').update(probe).digest('hex');
  await withPin(hash, async () => {
    const s = wasmPinStatus();
    assert.equal(s.armed, true, 'temp pin → armed');
    assert.equal(s.expected, hash, 'expected == temp pin hash');
  });
  assert.deepEqual(wasmPinStatus(), { armed: false, expected: null }, 'restored → off');
});

// ─── V④ pin mechanics ────────────────────────────────────────────────────────
await t('V④ sha384Hex matches node:crypto on a fixed vector', async () => {
  const { sha384Hex } = await import('../src/utils/vidsrcWasm.cjs');
  const buf = Buffer.from('task339 vendoring verdict vector', 'utf8');
  assert.equal(sha384Hex(buf), createHash('sha384').update(buf).digest('hex'));
  assert.equal(sha384Hex(Buffer.alloc(0)), '38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b', 'empty-input sha384 known vector');
});

await t('V④ header verdict present: the vendoring measurement is recorded where the next owner will read it', async () => {
  assert.match(wsrc, /Task 339 VENDORING VERDICT/, 'header carries the verdict');
  assert.match(wsrc, /40683dd5/, 'window-A hash recorded');
  assert.match(wsrc, /bd24e75b/, 'window-B hash recorded');
  assert.match(wsrc, /DELIBERATELY[\s/]*UNARMED/, 'pin-remains-unarmed decision recorded');
});

console.log(`\ntask339 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
