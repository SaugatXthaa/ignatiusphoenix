// Task 155b — RE the CURRENT stellar.rip bundles: endpoint flow + server catalog.
import fs from 'fs';
import { execSync } from 'child_process';

const j = JSON.parse(fs.readFileSync('/home/z/my-project/phoenix-analysis/scripts/task155_retest_results.json', 'utf8'));
const chunks = j.liveness._chunks || [];

const ENDPOINT_RE = /api\/(request-token|playback-init|playback-verify|playback-unavailable|encrypt|dead-sources|stream-encrypted|verify|challenge|pow|sources)[a-z-]*/gi;
const SERVER_RE = /["'](s\d{1,2})["'][,:\s]{0,40}(?:["']?name["']?\s*:\s*)?["']([A-Za-z]{3,12})["']/g;
const NAME_FIRST_RE = /["']?name["']?\s*:\s*["']([A-Za-z]{3,12})["'][,:\s]{0,60}["'](s\d{1,2})["']/g;

const endpointsAll = new Map(); // endpoint -> Set of chunk files
const servers = new Map();
for (const c of chunks) {
  let body;
  try {
    body = execSync(`curl -sS --max-time 15 -A Mozilla/5.0 https://stellar.rip${c}`, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch { continue; }
  const fname = c.split('/').pop();
  for (const m of body.matchAll(ENDPOINT_RE)) {
    const ep = m[0].toLowerCase();
    if (!endpointsAll.has(ep)) endpointsAll.set(ep, new Set());
    endpointsAll.get(ep).add(fname);
  }
  for (const m of body.matchAll(SERVER_RE)) {
    if (!/^(name|label|id|s)$/i.test(m[2]) && m[2].length >= 3) {
      if (!servers.has(m[1])) servers.set(m[1], { name: m[2], src: fname });
    }
  }
  for (const m of body.matchAll(NAME_FIRST_RE)) {
    if (!servers.has(m[2])) servers.set(m[2], { name: m[1], src: fname });
  }
}
console.log('=== ENDPOINTS in current bundles ===');
for (const [ep, files] of [...endpointsAll].sort()) console.log(' ', ep, '→', [...files].slice(0, 2).join(', '));
console.log('=== SERVER catalog seen ===');
for (const [id, v] of [...servers].sort((a, b) => (+a[0].slice(1)) - (+b[0].slice(1)))) console.log(' ', id, v.name, '@', v.src);
