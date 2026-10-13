#!/usr/bin/env node
// Task 257 — walk the full naukriadda hop ladder to the final host
import { gotScraping } from 'got-scraping';
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };

const sid = 'THpveVRFRjJpV3pwVUxzNUZOQk5KK2pWSkRsUXV6OC9TRkxtTXE2MWxwMGRXZ3RvRit3UFFNNGhsWUo3QjlXOHU1RGdpank4TkI1L2NkellmdG1zUDlRbDdOczdBVnZBV01md3dkNnpEaUtWVm5aVnp3UTh3d0pMQXF3Q2xOcFlMdzNtZ0FmUkMvVC91Ym9oMENhVzBjZGwveHZqWTFPQ3NtSHhKZ0tFcGVEYjRuWlFqTmRaTlRxcUlHdkpyWVpyMUtTMGlCV2cvQldUd1BIejZ2alNRRGsvNFpxcGt4Ymd2WHJIenlCWDh2cUlYNnA2YW1QRFNyNHhLUlhyWHNJNg==';

let url = 'https://en.thenaukriadda.in/';
let form = { _lp_http: sid };
let referer = url;

for (let hop = 0; hop < 6; hop++) {
  const r = await gotScraping({ url, method: 'POST', form, headers: { ...UA, Referer: referer }, timeout: { request: 25000 }, throwHttpErrors: false, followRedirect: true });
  const b = String(r.body || '');
  const forms = [...b.matchAll(/<form[^>]*action=["']([^"']*)["'][^>]*>([\s\S]*?)<\/form>/gi)];
  // pick the form with hidden inputs (the ladder form), not the search/home form
  let target = null;
  for (const f of forms) {
    const inputs = [...f[2].matchAll(/<input[^>]*type=["']hidden["'][^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)];
    if (inputs.length) { target = { action: f[1], inputs }; break; }
  }
  const family = b.match(/(hubcloud|hubdrive|gdflix|driveseed|gofile|pixeldrain|hubcdn|gdrive|1fichier|vikingfile|karfile|ranoz|krakenfiles)[^\s"'<>]*/i);
  console.log(`hop${hop}: ${r.statusCode} ${String(r.url || url).slice(0, 70)} len=${b.length}${family ? ' FAMILY:' + family[0].slice(0, 50) : ''}`);
  if (family) {
    // dump surrounding context of the family marker
    const idx = b.toLowerCase().indexOf(family[0].toLowerCase().split(/[^\w]/)[0]);
    console.log('   ctx:', b.slice(Math.max(0, idx - 150), idx + 200).replace(/\s+/g, ' ').slice(0, 320));
    break;
  }
  if (!target) { console.log('   no ladder form — chain ends'); break; }
  referer = String(r.url || url);
  const base = new URL(target.action || referer, referer);
  url = base.href;
  form = Object.fromEntries(target.inputs.map(i => [i[1], i[2]]));
  console.log(`   → next: ${url} inputs: ${target.inputs.map(i => i[1]).join(',')}`);
}
process.exit(0);
