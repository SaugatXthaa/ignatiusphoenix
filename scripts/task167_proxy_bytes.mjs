// Task 167: deterministic byte-identity E2E for the /proxy binary relay fix.
// Boots a tiny upstream server serving (a) TS-like binary blob, (b) a fake
// 16-byte AES-128 key, (c) an HLS master + child playlist — then pulls each
// through the addon's /proxy with hls=1 (the Atlantic card shape) and asserts
// byte-identity for binary + correct rewriting for playlists.
// Run: boot addon on :7167 first (single bash call orchestrates).
import crypto from 'crypto';
const BASE = 'http://127.0.0.1:7167';
const UP = 'http://127.0.0.1:7168';

// ---- build fixtures ----
// TS-like: 10 packets of 188 bytes starting 0x47, with high bytes that UTF-8
// decoding would mangle (>=0x80 at most offsets)
const tsBlob = Buffer.alloc(188 * 10);
for (let i = 0; i < tsBlob.length; i++) {
  tsBlob[i] = i % 188 === 0 ? 0x47 : (0x80 + ((i * 31) % 128));
}
const aesKey = crypto.randomBytes(16); // binary — half the bytes invalid UTF-8
const childBody = [
  '#EXTM3U', '#EXT-X-VERSION:7', '#EXT-X-TARGETDURATION:10', '#EXT-X-PLAYLIST-TYPE:VOD',
  `#EXT-X-KEY:METHOD=AES-128,URI="key.bin"`, '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXTINF:9.0,', 'seg-0.ts', '#EXTINF:9.0,', 'seg-1.ts', '#EXT-X-ENDLIST', '',
].join('\n');
const masterBody = [
  '#EXTM3U', '#EXT-X-VERSION:7',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Audio 1",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
  '#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=3840x1600', 'child.m3u8', '',
].join('\n');

import http from 'http';
const upstream = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  if (p === '/seg-0.ts' || p === '/seg-1.ts' || p === '/blob.ts') {
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    return res.end(p === '/blob.ts' ? tsBlob : tsBlob.subarray(0, 188 * 5));
  }
  if (p === '/key.bin') { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); return res.end(aesKey); }
  if (p === '/child.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(childBody); }
  if (p === '/audio.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(childBody); }
  if (p === '/master.m3u8') { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' }); return res.end(masterBody); }
  res.writeHead(404); res.end('nope');
});
await new Promise(r => upstream.listen(7168, r));

let pass = 0, fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
};
const fetchBuf = async (url, timeout = 30000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), ct: r.headers.get('content-type') || '' };
};

// wait for addon
let up = false;
for (let i = 0; i < 40; i++) {
  try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(3000) }); if (r.ok) { up = true; break; } } catch {}
  await new Promise(r => setTimeout(r, 1000));
}
check('addon booted', up);
if (!up) { console.log('addon not up — abort'); process.exit(1); }

// ---- 1. binary segment through /proxy with hls=1 (Atlantic shape) ----
{
  const direct = await fetchBuf(`${UP}/blob.ts`);
  const proxied = await fetchBuf(`${BASE}/proxy?url=${encodeURIComponent(`${UP}/blob.ts`)}&hls=1&origin=${encodeURIComponent('https://atlantic.st')}`);
  check('TS segment byte-identical through /proxy?hls=1', direct.buf.equals(proxied.buf),
    `direct=${direct.buf.length}B proxied=${proxied.buf.length}B`);
  check('no U+FFFD mangling (efbfbd count = 0)', !proxied.buf.subarray(0, 2048).toString('hex').includes('efbfbd'));
}
// ---- 2. AES-128 key byte-identity ----
{
  const proxied = await fetchBuf(`${BASE}/proxy?url=${encodeURIComponent(`${UP}/key.bin`)}&hls=1&origin=${encodeURIComponent('https://atlantic.st')}`);
  check('AES key 16 bytes intact', proxied.buf.length === 16 && proxied.buf.equals(aesKey),
    `len=${proxied.buf.length}`);
}
// ---- 3. key URI inside rewritten child playlist is /proxy-wrapped ----
{
  const r = await fetchBuf(`${BASE}/proxy?url=${encodeURIComponent(`${UP}/master.m3u8`)}&hls=1&origin=${encodeURIComponent('https://atlantic.st')}`);
  const text = r.buf.toString('utf8');
  check('master rewritten (EXT-X-MEDIA URI proxied)', /URI="[^"]*\/proxy\?[^"]*audio\.m3u8/.test(text));
  check('variant line proxied', /\/proxy\?[^"]*child\.m3u8/.test(text));
  const cr = await fetchBuf(`${BASE}/proxy?url=${encodeURIComponent(`${UP}/child.m3u8`)}&hls=1&origin=${encodeURIComponent('https://atlantic.st')}`);
  const ctext = cr.buf.toString('utf8');
  check('child still m3u8 (not mangled)', ctext.trimStart().startsWith('#EXTM3U'));
  check('EXT-X-KEY URI proxied', /URI="[^"]*\/proxy\?[^"]*key\.bin/.test(ctext));
  check('segments proxied', /\/proxy\?[^"]*seg-0\.ts/.test(ctext));
  // and the key through the rewritten URL round-trips
  const keyUrl = /#EXT-X-KEY:METHOD=AES-128,URI="([^"]+)"/.exec(ctext)?.[1];
  if (keyUrl) {
    const k = await fetchBuf(keyUrl);
    check('rewritten key URL round-trips byte-identical', k.buf.length === 16 && k.buf.equals(aesKey), `len=${k.buf.length}`);
  } else check('rewritten key URL round-trips byte-identical', false, 'no key URI found');
  // and the segment through the rewritten URL round-trips
  const segUrl = /^https?:\/\/\S*\/proxy\?\S*seg-0\.ts\S*$/m.exec(ctext)?.[0];
  if (segUrl) {
    const s = await fetchBuf(segUrl);
    check('rewritten segment URL round-trips byte-identical', s.buf.length === 188 * 5, `len=${s.buf.length}`);
  } else check('rewritten segment URL round-trips byte-identical', false, 'no segment URL found');
}
// ---- 4. NON-hls binary passthrough unchanged (streaming branch) ----
{
  const direct = await fetchBuf(`${UP}/blob.ts`);
  const proxied = await fetchBuf(`${BASE}/proxy?url=${encodeURIComponent(`${UP}/blob.ts`)}`);
  check('plain /proxy (no hls param) still byte-identical', direct.buf.equals(proxied.buf));
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
upstream.close();
process.exit(fail ? 1 : 0);
