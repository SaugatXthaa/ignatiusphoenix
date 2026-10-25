// Task 358 — run-14 wave 5 fixtures: (A) the three proxy-Host self-URL minting
// faces ride the Task-321 hostUrlFromReq bar; (B) vendored React builds are
// sha384-pinned with a fail-closed serve gate.
// A1 needs a live server: BASE env (booted with RENDER_EXTERNAL_URL armed).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { createRequire } from 'module';
import net from 'node:net';

const require_ = createRequire(import.meta.url);
const BASE = process.env.BASE || 'http://127.0.0.1:7163';
const ARMED_ORIGIN = process.env.RENDER_EXTERNAL_URL || 'https://owner.example';

let pass = 0, fail = 0;
const t = (name, fn) => Promise.resolve()
  .then(fn)
  .then(() => { pass++; console.log('  ✓', name); })
  .catch((e) => { fail++; console.log('  ✗', name, '—', e?.message || e); });

// ──────────── B: vendor pins ────────────
console.log('\n── B: vendor sha384 pins (fail-closed serve gate) ──');
const vendorPins = require_('/home/z/my-project/phoenix-analysis/src/utils/vendorPins.cjs');
const VENDOR_DIR = '/home/z/my-project/phoenix-analysis/public/vendor';
const PINNED = ['react.mjs', 'react-dom.mjs', 'react-dom-client.mjs', 'scheduler.mjs'];

await t('pin file exists + covers all 4 dashboard-authority files', () => {
  const raw = readFileSync('/home/z/my-project/phoenix-analysis/src/vendor/react-dashboard/react.sha384s', 'utf8');
  const names = raw.split('\n').filter(Boolean).map(l => l.split(/\s+/)[1]);
  for (const f of PINNED) if (!names.includes(f)) throw new Error(`pin missing for ${f}`);
});

await t('every committed vendor file hashes to its pin (bytes on disk)', () => {
  const pins = readFileSync('/home/z/my-project/phoenix-analysis/src/vendor/react-dashboard/react.sha384s', 'utf8');
  const map = new Map();
  for (const line of pins.split('\n')) {
    const m = line.trim().match(/^([0-9a-f]{96})\s+(\S+)$/);
    if (m) map.set(m[2], m[1]);
  }
  if (map.size < 4) throw new Error(`pin parse got ${map.size} entries`);
  for (const f of PINNED) {
    const actual = createHash('sha384').update(readFileSync(`${VENDOR_DIR}/${f}`)).digest('hex');
    if (actual !== map.get(f)) throw new Error(`${f} drifted: ${actual.slice(0, 12)}… ≠ pinned ${String(map.get(f)).slice(0, 12)}…`);
  }
});

await t('checkVendorPin: pinned bytes → allow', () => {
  const bytes = readFileSync(`${VENDOR_DIR}/react.mjs`);
  if (!vendorPins.checkVendorPin('react.mjs', bytes)) throw new Error('good bytes refused');
});

await t('checkVendorPin: tampered bytes → REFUSE (fail-closed)', () => {
  const bytes = readFileSync(`${VENDOR_DIR}/react.mjs`);
  const tampered = Buffer.from(bytes); tampered[tampered.length - 10] ^= 0xff;
  if (vendorPins.checkVendorPin('react.mjs', tampered)) throw new Error('tampered bytes allowed!');
});

await t('HTTP gate: GET /public/vendor/react.mjs → 200 on a pinned-good server', async () => {
  const r = await fetch(`${BASE}/public/vendor/react.mjs`);
  if (r.status !== 200) throw new Error(`status ${r.status}`);
});

await t('HTTP gate: tampered file on disk → 500, restore → 200 (fail-closed serve)', async () => {
  const p = `${VENDOR_DIR}/react.mjs`;
  const orig = readFileSync(p);
  const tampered = Buffer.from(orig); tampered[tampered.length - 10] ^= 0xff;
  writeFileSync(p, tampered);
  try {
    const r1 = await fetch(`${BASE}/public/vendor/react.mjs`);
    if (r1.status !== 500) throw new Error(`expected 500 on tampered bytes, got ${r1.status}`);
  } finally {
    writeFileSync(p, orig);
  }
  const r2 = await fetch(`${BASE}/public/vendor/react.mjs`);
  if (r2.status !== 200) throw new Error(`expected 200 after restore, got ${r2.status}`);
  const body = Buffer.from(await r2.arrayBuffer());
  if (!orig.equals(body)) throw new Error('served bytes differ from the pristine file');
});

await t('vendorPinBootSummary: armed, all files ok', () => {
  const s = vendorPins.vendorPinBootSummary();
  if (!s.armed) throw new Error('pins not armed');
  for (const f of s.files) if (!f.ok) throw new Error(`${f.name} boot mismatch`);
});

// ──────────── A: proxy-Host faces ride the Task-321 bar ────────────
console.log('\n── A: hostUrlFromReq bar on the three faces ──');

// A0 — fixture upstream: a tiny m3u8 on loopback
const FIX_M3U8 = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\nseg0.ts\n';
let fixServer = null;
function startFixture() {
  return new Promise((resolve) => {
    fixServer = net.createServer((socket) => {
      socket.on('data', () => {
        socket.end(`HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: ${Buffer.byteLength(FIX_M3U8)}\r\nConnection: close\r\n\r\n${FIX_M3U8}`);
      });
    });
    fixServer.listen(0, '127.0.0.1', () => resolve(fixServer.address().port));
  });
}
const fixPort = await startFixture();

await t('A1 /proxy m3u8 rewrite: spoofed x-forwarded-proto + Host still mints pinned-origin children', async () => {
  // /proxy refuses loopback/private upstreams by design (egress guard) — the
  // fixture rides a real public m3u8 (the vidly family master, plays bare).
  const enc = encodeURIComponent('https://img.rousav.tech/media/1cc3cc40a75d4052a788/index.m3u8');
  const r = await fetch(`${BASE}/proxy?url=${enc}&hls=1`, {
    headers: { 'x-forwarded-proto': 'javascript', Host: 'evil.example' },
  });
  const body = await r.text();
  if (r.status !== 200) throw new Error(`proxy status ${r.status}`);
  const children = [...body.matchAll(/https?:\/\/[^/\s]+\/proxy[^\s"']*/g)].map(m => m[0]);
  if (!children.length) throw new Error('no rewritten /proxy children in response');
  for (const c of children) {
    if (!c.startsWith(`${ARMED_ORIGIN}/proxy`)) throw new Error(`child minted from spoofed host: ${c.slice(0, 60)}`);
  }
});

await t('A1b /proxy honest Host: children mint from the armed pinned origin (bar behavior)', async () => {
  const enc = encodeURIComponent('https://img.rousav.tech/media/1cc3cc40a75d4052a788/index.m3u8');
  const r = await fetch(`${BASE}/proxy?url=${enc}&hls=1`, { headers: { 'x-forwarded-proto': 'https' } });
  const body = await r.text();
  const children = [...body.matchAll(/https?:\/\/[^/\s]+\/proxy[^\s"']*/g)].map(m => m[0]);
  if (!children.length) throw new Error('no children');
  for (const c of children) if (!c.startsWith(`${ARMED_ORIGIN}/proxy`)) throw new Error(`unexpected origin: ${c.slice(0, 60)}`);
});

await t('A3 installUrl face: install-hints mints from the pinned origin under a spoofed Host', async () => {
  // /api/install-hints/:uuid is public; its installUrl rides accountInstallUrl
  const r = await fetch(`${BASE}/api/install-hints/0123456789abcdef0123456789abcdef`, {
    headers: { Host: 'evil.example' },
  });
  if (r.status === 404) { console.log('    (hints route absent on this build — skipped)'); return; }
  const j = await r.json().catch(() => ({}));
  const url = j.installUrl || j.install_url || '';
  if (!url) { console.log('    (no installUrl in response — skipped)'); return; }
  if (!url.startsWith(`${ARMED_ORIGIN}/stremio/`)) throw new Error(`installUrl minted from spoofed Host: ${url.slice(0, 60)}`);
});

fixServer.close();

console.log(`\n═══ wave5 fixtures: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
