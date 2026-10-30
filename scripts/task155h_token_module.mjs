// Task 155h — dump the getCachedStreamToken implementation (module 664710)
// from the lazily-loaded chunk: how /api/playback-init is called, what body
// it sends, and how responses (503 / verification-required) are handled.
import { execSync } from 'child_process';

const CHUNK = '/_next/static/chunks/2yev3f09h3tev.js';
const body = execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${CHUNK}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
console.log('chunk bytes:', body.length);

// every occurrence of playback-init + verify-turnstile + turnstile with wide windows
const needles = ['/api/playback-init', 'verify-turnstile', 'turnstile', 'playback-unavailable', 'streamToken'];
for (const n of needles) {
  let idx = 0, count = 0;
  while ((idx = body.toLowerCase().indexOf(n.toLowerCase(), idx)) !== -1 && count < 3) {
    console.log(`\n--- [${n}] @${idx} ---`);
    console.log(body.slice(Math.max(0, idx - 700), idx + 900).replace(/\n/g, '⏎'));
    idx += n.length; count++;
  }
}
