// Task 155c — extract the verify-turnstile + encrypt flow context from the
// CURRENT stellar.rip player chunks (evidence for the add/no-add decision).
import { execSync } from 'child_process';

const CHUNKS = ['/_next/static/chunks/167mop9mezflk.js', '/_next/static/chunks/18237tnv3gmvt.js', '/_next/static/chunks/0-bx45a3m-qpp.js', '/_next/static/chunks/10u_vmwhdvj31.js'];
const NEEDLES = ['verify-turnstile', 'turnstile', 'siteKey', 'sitekey', 'cf-turnstile', 'playback-init', 'encrypt', 'stream-encrypted', 'playback-unavailable'];

for (const c of CHUNKS) {
  let body;
  try {
    body = execSync(`curl -sS --max-time 20 -A Mozilla/5.0 https://stellar.rip${c}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) { console.log(c, 'FETCH-ERR'); continue; }
  console.log(`\n########## ${c} (${body.length} bytes) ##########`);
  const hits = [];
  for (const n of NEEDLES) {
    let idx = 0, count = 0;
    while ((idx = body.toLowerCase().indexOf(n.toLowerCase(), idx)) !== -1 && count < 4) {
      const start = Math.max(0, idx - 260);
      const end = Math.min(body.length, idx + n.length + 340);
      hits.push(`--- [${n}] @${idx} ---\n` + body.slice(start, end).replace(/\n/g, '⏎'));
      idx += n.length; count++;
    }
  }
  console.log(hits.join('\n') || '(no needles)');
}
