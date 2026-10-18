// Task 150: live unit test for the /dl play-time resolvers (no server boot).
import { encodeDl, decodeDl, resolveDl } from '../src/utils/playtimeResolve.js';

const hostUrl = { origin: 'http://localhost:7000' };

// 0. codec round-trip
const p = { r: 'hub', u: 'https://hubcloud.ist/drive/1vt1mfxu6h6c1uy' };
const enc = encodeDl(p);
const dec = decodeDl(enc);
if (JSON.stringify(dec) !== JSON.stringify(p)) { console.log('FAIL codec round-trip'); process.exit(1); }
console.log('PASS codec round-trip:', enc.slice(0, 48) + '…');

// 1. hub drive resolver against a LIVE drive link (the one measured 36GB matroska)
try {
  const t0 = Date.now();
  const out = await resolveDl({ r: 'hub', u: 'https://hubcloud.ist/drive/1vt1mfxu6h6c1uy' }, { hostUrl });
  console.log(`hub resolve OK ${Date.now() - t0}ms → ${out.location.slice(0, 110)}`);
  // follow + probe the final
  const res = await fetch(out.location, { headers: { Range: 'bytes=0-15' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const buf = Buffer.from(await (await res.body.getReader().read()).value || []);
  console.log(`  final probe: ${res.status} ct=${res.headers.get('content-type')} magic=${JSON.stringify(buf.toString('latin1').slice(0, 6))} len=${res.headers.get('content-range') || res.headers.get('content-length')}`);
  if (res.status !== 206 && res.status !== 200) { console.log('FAIL hub final status'); process.exit(1); }
  console.log('PASS hub end-to-end (stable payload → fresh 206 media)');
} catch (e) {
  console.log('hub resolve ERR:', e.message);
  process.exit(1);
}

// 2. SSRF guard: non-hubcloud payload must throw
try {
  await resolveDl({ r: 'hub', u: 'https://evil.example.com/drive/x' }, { hostUrl });
  console.log('FAIL SSRF guard did not throw');
  process.exit(1);
} catch (e) {
  console.log('PASS SSRF guard:', e.message.slice(0, 50));
}

// 3. unknown resolver key must throw
try {
  await resolveDl({ r: 'nope' }, { hostUrl });
  console.log('FAIL unknown key did not throw');
  process.exit(1);
} catch (e) {
  console.log('PASS unknown resolver key rejected');
}

console.log('ALL LIVE UNIT CHECKS DONE');
process.exit(0);
