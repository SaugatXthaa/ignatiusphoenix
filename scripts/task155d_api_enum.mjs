// Task 155d — enumerate EVERY /api/* endpoint in the current stellar.rip
// bundles, find getCachedStreamToken (module 664710), and check whether the
// embed/watch page itself carries a Turnstile gate.
import { execSync } from 'child_process';
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task155_retest_results.json', 'utf8'));
const chunks = j.liveness._chunks || [];

const API_RE = /\/api\/[a-zA-Z0-9_-]+/g;
const apis = new Map();
let tokenModChunk = null, tokenModBody = null;

for (const c of chunks) {
  let body;
  try {
    body = execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${c}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch { continue; }
  const fname = c.split('/').pop();
  for (const m of body.matchAll(API_RE)) {
    const ep = m[0].toLowerCase();
    if (!apis.has(ep)) apis.set(ep, new Set());
    apis.get(ep).add(fname);
  }
  if (/getCachedStreamToken/.test(body) && !tokenModChunk) { tokenModChunk = fname; tokenModBody = body; }
  if (body.includes('664710') && /664710[\s\S]{0,200}getCachedStreamToken|getCachedStreamToken[\s\S]{0,200}664710/.test(body) && !tokenModChunk) {
    tokenModChunk = fname; tokenModBody = body;
  }
}
console.log('=== ALL /api/* endpoints in bundles ===');
for (const [ep, files] of [...apis].sort()) console.log(' ', ep.padEnd(34), '→', [...files].slice(0, 2).join(', '));
console.log('\ngetCachedStreamToken module found in:', tokenModChunk || '(not in scanned chunks)');

if (tokenModBody) {
  // dump context around getCachedStreamToken definition + its fetch calls
  const idx = tokenModBody.indexOf('getCachedStreamToken');
  for (let k = 0; k < 3 && idx >= 0; k++) {
    const at = k === 0 ? idx : tokenModBody.indexOf('getCachedStreamToken', at + 400);
    if (at < 0) break;
    console.log(`\n--- context @${at} ---`);
    console.log(tokenModBody.slice(Math.max(0, at - 300), at + 700).replace(/\n/g, '⏎'));
  }
  // any fetch( in that chunk
  console.log('\n--- fetch targets in token chunk ---');
  for (const m of tokenModBody.matchAll(/fetch\((["'`])([^"'`]+)\1/g)) console.log('  fetch →', m[2]);
}

// embed page: does the watch flow itself carry Turnstile?
const embed = execSync('curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip/en/watch/embed/movie/27205', { encoding: 'utf8', maxBuffer: 1024 * 1024 });
console.log('\n=== embed page markers ===');
console.log('  bytes:', embed.length);
for (const n of ['turnstile', '0x4AAAAAAEX', 'challenge', 'verify', 'playback-init', 'request-token']) {
  console.log(`  ${n}:`, embed.toLowerCase().includes(n.toLowerCase()) ? 'PRESENT' : 'absent');
}
