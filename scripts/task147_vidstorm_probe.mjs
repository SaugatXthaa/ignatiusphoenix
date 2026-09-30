#!/usr/bin/env node
// Task 147: raflix vidstorm fallback probe — replicate resolveVidStorm flow
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { createRequire } = await import('module');
import { createRequire as cr } from 'module';
const req = cr(import.meta.url);
let vidstormDecrypt;
try {
  ({ vidstormDecrypt } = await import('/home/z/my-project/phoenix-analysis/src/utils/vidstorm-decrypt.cjs'));
} catch (e) {
  console.log('import fail:', e.message);
  const m = req('/home/z/my-project/phoenix-analysis/src/utils/vidstorm-decrypt.cjs');
  console.log('cjs keys:', Object.keys(m));
  vidstormDecrypt = m.vidstormDecrypt || m.decrypt || m.default;
}

const apiPath = 'https://vidstorm.ru/api/movie/27205';
const res = await fetch(apiPath, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
console.log('HTTP', res.status, res.url);
if (res.ok) {
  const servers = await res.json();
  for (const [name, srv] of Object.entries(servers)) {
    if (!srv || typeof srv !== 'object' || !srv.url) { console.log(name, '→ empty'); continue; }
    if (srv.type && !/hls/i.test(String(srv.type))) { console.log(name, '→ non-hls type', srv.type); continue; }
    const real = vidstormDecrypt ? vidstormDecrypt(srv.url) : 'NO-DECRYPTOR';
    console.log(name, '→ decrypted:', String(real).slice(0, 80));
    if (real && /^https?:/i.test(String(real))) {
      try {
        const vr = await fetch(real, { headers: { 'User-Agent': UA, Origin: 'https://vidstorm.ru' }, signal: AbortSignal.timeout(8000) });
        const body = await vr.text();
        console.log('   validate:', vr.status, body.slice(0, 40).replace(/\n/g, ' '));
      } catch (e) { console.log('   validate ERR:', e.message.slice(0, 60)); }
    }
  }
}
