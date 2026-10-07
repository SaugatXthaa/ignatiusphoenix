// Task 155g — discover lazily-loaded turbopack chunks by mining .js filename
// fragments out of every known chunk + the embed flight payload, then scan
// the new chunks for module 664710 / stream-token endpoints.
import { execSync } from 'child_process';
import fs from 'fs';

const j = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task155_retest_results.json', 'utf8'));
const known = new Set(j.liveness._chunks || []);

function fetchText(pathname) {
  return execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${pathname}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

const all = new Set(known);
const mine = (body) => {
  // bare chunk filenames:  [a-z0-9_]{8,24}.js  (turbopack names are concatenated onto prefixes)
  for (const m of body.matchAll(/\b([a-z0-9_]{6,28})\.js\b/g)) {
    const name = m[1] + '.js';
    const asFull = '/_next/static/chunks/' + name;
    all.add(asFull);
  }
};
const embed = fetchText('/en/watch/embed/movie/27205');
mine(embed);
for (const c of [...known]) { try { mine(fetchText(c)); } catch {} }

const fresh = [...all].filter(c => !known.has(c));
console.log('known:', known.size, 'after mining:', all.size, 'fresh candidates:', fresh.length);

const API_RE = /\/api\/[a-zA-Z0-9_-]+/g;
const apis = new Map();
let found = 0;
for (const c of fresh) {
  let body;
  try { body = fetchText(c); } catch { all.delete(c); continue; }
  if (body.startsWith('<')) { all.delete(c); continue; } // 404 HTML
  found++;
  const fname = c.split('/').pop();
  const mdef = body.match(/664710\s*:\s*[\(f]/);
  if (mdef || body.includes('getCachedStreamToken')) {
    console.log(`\n===== HIT in ${fname} (664710 def=${!!mdef}) =====`);
    const at = mdef ? mdef.index : body.indexOf('getCachedStreamToken');
    console.log(body.slice(Math.max(0, at - 250), at + 1600).replace(/\n/g, '⏎'));
  }
  for (const m of body.matchAll(API_RE)) {
    const ep = m[0].toLowerCase();
    if (!apis.has(ep)) apis.set(ep, new Set());
    apis.get(ep).add(fname);
  }
}
console.log('\nfresh chunks actually fetched OK:', found);
console.log('=== /api/* endpoints in fresh chunks ===');
for (const [ep, files] of [...apis].sort()) console.log(' ', ep.padEnd(30), '→', [...files].slice(0, 3).join(', '));
