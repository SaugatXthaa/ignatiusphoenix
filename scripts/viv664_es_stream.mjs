// Task 664: /api/es streaming test — read SSE chunks progressively
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const viv = require_('/home/z/my-project/phoenix-analysis/src/nuvio/vivarium.cjs');

const CV = 'b0a1e07be374';
const TAIL = '68cdc7a7120f1dedb91cbfd78403352ffa28c79b31c391d5df685861d69f84b5';
const BASE = 'https://vivarium.st';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const ORIGIN = { Origin: 'https://vivarium.st', Referer: 'https://vivarium.st/' };

function sign(method, path, ts, nonce) {
  const msg = method.toUpperCase() + '\n' + path + '\n' + ts + (nonce ? '\n' + nonce : '') + '\n' + TAIL;
  return viv.hmacSha256Hex(viv.encodeUtf8(msg));
}
async function getNonces() {
  const r = await fetch(BASE + '/api/n', { headers: { 'User-Agent': UA, Accept: '*/*', ...ORIGIN }, signal: AbortSignal.timeout(15000) });
  return r.json();
}
async function esStream(path, nonce, deadlineMs) {
  const ts = String(Math.floor(Date.now() / 1000));
  const h = { 'User-Agent': UA, Accept: '*/*', ...ORIGIN, 'x-ts': ts, 'x-cv': CV, 'x-sig': sign('GET', path, ts, nonce) };
  if (nonce) h['x-nonce'] = nonce;
  const t0 = Date.now();
  const r = await fetch(BASE + path, { headers: h, signal: AbortSignal.timeout(deadlineMs) });
  console.log(path.slice(0, 70), '->', r.status);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', events = 0, samples = [];
  while (Date.now() - t0 < deadlineMs - 1000) {
    const { done, value } = await reader.read().catch(() => ({ done: true }));
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const l of lines) {
      if (l.startsWith('event:')) { events++; samples.push('EVT: ' + l.slice(0, 90)); }
      else if (l.startsWith('data:')) { if (l.includes('source') || samples.length < 6) samples.push('DAT: ' + l.slice(5, 200)); }
    }
    if (buf.includes('event: done')) { samples.push('DONE-LINE: ' + buf.slice(0, 100)); break; }
  }
  console.log('  events:', events);
  for (const s of samples.slice(0, 14)) console.log('  ', s);
}
const n = await getNonces();
await esStream('/api/es?id=27205&type=movie', n[0], 22000);
await esStream('/api/es?id=209867&type=tv&s=1&e=1', n[1] || n[0], 22000);
