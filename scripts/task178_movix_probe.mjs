// Task 178: Movix onboarding probes — uqload unpack + veev dood flow.
import { unpackEval } from '../src/utils/embed.js';
import { readFileSync } from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ── 1. uqload packer unpack (offline from the saved page) ──
const html = readFileSync('/tmp/uq3.html', 'utf8');
let unpacked = '';
try {
  unpacked = unpackEval(html);
  console.log('uqload unpacked OK, length:', unpacked.length);
  console.log('uqload unpacked head:', unpacked.slice(0, 300));
} catch (e) {
  console.log('unpackEval failed:', e.message);
  // manual: the uqload packer may use a different tail — grab it raw
  const m = html.match(/eval\(function\(p,a,c,k,e,[\s\S]{0,80}?\)\)/);
  console.log('packer head found:', !!m);
}
const mp4 = unpacked.match(/"(https?:[^"]+\.mp4[^"]*)"/) || unpacked.match(/file:\s*"([^"]+)"/);
console.log('uqload file:', mp4?.[1]);
const qual = unpacked.match(/label:\s*"([^"]+)"/);
console.log('uqload label:', qual?.[1]);
