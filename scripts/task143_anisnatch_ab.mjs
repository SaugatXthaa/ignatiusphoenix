#!/usr/bin/env node
// anisnatch family A/B: mint cards locally, probe EACH family url via prod /proxy vs sandbox
import { createRequire } from 'module';
const require_ = createRequire(new URL('../src/nuvio/', import.meta.url));
const mod = require_('./anisnatch.cjs');

const res = await mod.getStreams({ title: "Frieren: Beyond Journey's End", year: 2023 }, 'tv', 1, 1);
console.log('cards:', res.length);
const PROD = 'https://ignatiusphoenix-5zrn.onrender.com';
const seen = new Set();
for (const s of res) {
  const u = String(s.url);
  let host = '?'; try { host = new URL(u).hostname; } catch {}
  if (seen.has(host)) continue;
  seen.add(host);
  // fetch card meta referer? scraper result has referer at top-level? inspect
  const referer = s.referer || s.job?.referer || '';
  console.log('family:', host, '| referer:', referer || '(none)', '| card-label:', s.name);
  const q = (x) => encodeURIComponent(x);
  const t0 = Date.now();
  try {
    const r = await fetch(`${PROD}/proxy?url=${q(u)}${referer ? `&referer=${q(referer)}` : ''}`, { signal: AbortSignal.timeout(25000) });
    const txt = await r.text();
    console.log(`   PROD proxy: HTTP ${r.status} ${txt.length}b ${(Date.now()-t0)/1000}s | head: ${txt.slice(0, 40).replace(/\n/g, ' ')}`);
  } catch (e) { console.log('   PROD proxy FAIL:', e?.message); }
  try {
    const r2 = await fetch(u, { headers: referer ? { Referer: referer, 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' } : { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const t2 = await r2.text();
    console.log(`   SANDBOX   : HTTP ${r2.status} ${t2.length}b | head: ${t2.slice(0, 40).replace(/\n/g, ' ')}`);
  } catch (e) { console.log('   SANDBOX FAIL:', e?.message); }
}
console.log('sample result keys:', Object.keys(res[0] || {}));
process.exit(0);
