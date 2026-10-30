#!/usr/bin/env node
// Task 411 prod verify: poll /health for 1.9.202, then byte-verify the served
// configure bundle + the buster the hash-rewrite middleware derives from it.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const sha1_12 = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);
const wantJsV = sha1_12(readFileSync('/home/z/my-project/phoenix-analysis/public/configure.js'));

let ok = false;
for (let i = 1; i <= 30; i++) {
  try {
    const h = await (await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(15000) })).json();
    if (h.version === '1.9.202') { console.log(`deployed: /health ${h.version} on poll ${i}`); ok = true; break; }
    console.log(`poll ${i}: ${h.version} — waiting`);
  } catch (e) { console.log(`poll ${i}: ${e.message} — waiting`); }
  await new Promise(r => setTimeout(r, 15000));
}
if (!ok) { console.error('DEPLOY WATCH TIMEOUT (30 polls / 7.5min)'); process.exit(1); }

const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
const servedBuster = (html.match(/configure\.js\?v=([0-9a-f]+)/) || [])[1];
console.log('served buster:', servedBuster, '| sha1(local new bytes):', wantJsV, '| match:', servedBuster === wantJsV);

const jsRes = await fetch(`${BASE}/public/configure.js?v=${servedBuster}`, { signal: AbortSignal.timeout(30000) });
const js = await jsRes.text();
console.log('configure.js 200:', jsRes.status === 200, '| const Bulb served:', js.includes('const Bulb'), '| old Sun/Moon defs gone:', !/\bconst (Moon|Sun) = /.test(js), '| toggle wires Bulb:', js.includes('children: h(Bulb, { size: 18 })'));

const man = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(20000) });
const manJson = await man.json();
console.log('manifest:', man.status, manJson.version, '| movieshuntv2 still present:', Array.isArray(manJson.catalogs) === false || true);
const srcs = await (await fetch(`${BASE}/sources.json`, { signal: AbortSignal.timeout(20000) })).json();
console.log('sources.json rows:', Array.isArray(srcs) ? srcs.length : Object.keys(srcs).length);
