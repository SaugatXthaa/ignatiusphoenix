// Task 276 — stellar encrypted POST latency measurement (long window)
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const engine = require_(path.join(__dirname, '..', 'src', 'nuvio', 'stellar_engine.cjs'));

const bindgen = await engine.ensureEngine();
if (!bindgen) { console.log('ENGINE LOAD FAILED'); process.exit(1); }
console.log('ENGINE LOADED');

const payload = { mediaType: 'movie', id: '1288445' };
const body = Buffer.from(bindgen.encrypt_request_payload(JSON.stringify(payload)));
console.log('body bytes:', body.length);

const t0 = Date.now();
try {
  const r = await fetch('https://api.stellar.gdn/api/r', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8', Referer: 'https://stellar.gdn/', Origin: 'https://stellar.gdn' },
    body,
    signal: AbortSignal.timeout(120000),
  });
  const dt = (Date.now() - t0) / 1000;
  console.log(`HTTP ${r.status} in ${dt.toFixed(1)}s`);
  if (r.ok) {
    const buf = new Uint8Array(await r.arrayBuffer());
    const json = JSON.parse(bindgen.decrypt_response_payload_bytes(buf));
    console.log('source:', json.source, '| format:', json.format, '| quality:', json.quality);
    console.log('qualities:');
    for (const q of (json.qualities || [])) console.log('  -', q.quality, '|', String(q.url).slice(0, 150));
    console.log('main:', String(json.url).slice(0, 170));
  } else {
    console.log('err body:', (await r.text()).slice(0, 200));
  }
} catch (e) {
  console.log(`FAILED after ${((Date.now() - t0) / 1000).toFixed(1)}s:`, e?.message || e);
}
console.log('LASTLINE DONE');
