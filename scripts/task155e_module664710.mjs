// Task 155e — find the DEFINITION of webpack module 664710 (getCachedStreamToken)
// and dump context around the opaque /api/4505f21c endpoint.
import { execSync } from 'child_process';
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task155_retest_results.json', 'utf8'));
const chunks = j.liveness._chunks || [];

function fetchChunk(c) {
  return execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${c}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// webpack module ids are defined like: 664710:(e,t,r)=>{...}  or  664710:function(...)
for (const c of chunks) {
  let body;
  try { body = fetchChunk(c); } catch { continue; }
  const fname = c.split('/').pop();
  const mdef = body.match(/664710\s*:\s*[\(f]/);
  if (mdef) {
    console.log(`\n===== MODULE 664710 DEFINITION in ${fname} @${mdef.index} =====`);
    console.log(body.slice(mdef.index, mdef.index + 2600).replace(/\n/g, '⏎'));
  }
  const opaque = body.indexOf('/api/4505f21c');
  if (opaque >= 0) {
    console.log(`\n===== OPAQUE /api/4505f21c context in ${fname} @${opaque} =====`);
    console.log(body.slice(Math.max(0, opaque - 500), opaque + 900).replace(/\n/g, '⏎'));
  }
}

// embed page gate markers
// embed page gate markers (does the watch flow itself carry Turnstile?)
const embed = execSync('curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip/en/watch/embed/movie/27205', { encoding: 'utf8', maxBuffer: 1024 * 1024 });
console.log('\n=== embed page markers ===');
console.log('  bytes:', embed.length);
for (const n of ['turnstile', '0x4AAAAAAEX', 'challenge', 'playback-init', 'request-token', 'verify']) {
  console.log(`  ${n}:`, embed.toLowerCase().includes(n.toLowerCase()) ? 'PRESENT' : 'absent');
}
