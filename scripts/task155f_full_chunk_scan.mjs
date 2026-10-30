// Task 155f — discover ALL turbopack chunk files (runtime map + flight data),
// then locate webpack module 664710 (getCachedStreamToken) among them.
import { execSync } from 'child_process';
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task155_retest_results.json', 'utf8'));
const known = j.liveness._chunks || [];

function fetchText(pathname) {
  return execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${pathname}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const all = new Set(known);
// 1. flight data in the embed HTML may reference more chunks
const embed = fetchText('/en/watch/embed/movie/27205');
for (const m of embed.matchAll(/\/_next\/static\/[a-zA-Z0-9_/.-]+\.js/g)) all.add(m[0]);
// 2. runtime chunks carry the chunk-id → file map
for (const c of [...all]) {
  if (!/turbopack|runtime|main|webpack/i.test(c)) continue;
  try {
    const body = fetchText(c);
    for (const m of body.matchAll(/\/_next\/static\/[a-zA-Z0-9_/.-]+\.js/g)) all.add(m[0]);
    for (const m of body.matchAll(/"([a-z0-9_]{8,20})"\s*:\s*"([a-z0-9_/.-]+\.js)"/gi)) {
      all.add('/_next/static/chunks/' + m[2].replace(/^.*chunks\//, ''));
    }
  } catch {}
}
console.log('total distinct chunk paths:', all.size);

// 3. scan every chunk for module 664710 definition + token endpoints
const API_RE = /\/api\/[a-zA-Z0-9_-]+/g;
const apis = new Map();
for (const c of all) {
  let body;
  try { body = fetchText(c); } catch { continue; }
  const fname = c.split('/').pop();
  const mdef = body.match(/664710\s*:\s*[\(f]/);
  const hasToken = /getCachedStreamToken/.test(body);
  if (mdef || (hasToken && /function\s|=>/.test(body.slice(Math.max(0, body.indexOf('getCachedStreamToken') - 400), body.indexOf('getCachedStreamToken'))))) {
    console.log(`\n===== 664710/getCachedStreamToken in ${fname} (def=${!!mdef}) =====`);
    const at = mdef ? mdef.index : body.indexOf('getCachedStreamToken');
    console.log(body.slice(Math.max(0, at - 200), at + 1800).replace(/\n/g, '⏎'));
  }
  for (const m of body.matchAll(API_RE)) {
    const ep = m[0].toLowerCase();
    if (!apis.has(ep)) apis.set(ep, new Set());
    apis.get(ep).add(fname);
  }
}
console.log('\n=== ALL /api/* endpoints across ALL chunks ===');
for (const [ep, files] of [...apis].sort()) console.log(' ', ep.padEnd(30), '→', [...files].slice(0, 2).join(', '));
