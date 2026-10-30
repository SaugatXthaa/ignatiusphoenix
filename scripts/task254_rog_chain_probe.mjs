#!/usr/bin/env node
// Task 254 — RogMovies nexdrive mirror-chain probe (live validation for the port).
// Follows the real mirrors found on a 2160p post:
//   nexdrive.fit/genxfm{id}/ → 301 nexdrive.beer → buttons:
//     V-Cloud [Resumable] → vcloud.beer
//     V-Drive [Multi]     → one.vegadrive.app
//     Filepress [G-Drive] → filebee.xyz → new1.filepress.lat (curl 403; got-scraping?)
// Goal: find which mirror yields a DIRECT playable URL (googleusercontent/drive class).

import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const H = { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' };

async function get(url, referer) {
  const r = await gotScraping({
    url, followRedirect: true, headers: { ...H, ...(referer ? { referer } : {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  });
  return { status: r.statusCode, body: r.body || '', final: r.url || url };
}
function show(tag, r, pats) {
  console.log(`\n== ${tag}: HTTP ${r.status} len=${r.body.length} final=${r.final.slice(0, 90)}`);
  for (const p of pats) {
    const hits = [...new Set((r.body.match(new RegExp(p, 'gi')) || []))].slice(0, 4);
    if (hits.length) { console.log(`  ${p.slice(0, 48)}:`); hits.forEach(h => console.log('   ', h.slice(0, 130))); }
  }
}

// 1. nexdrive page (fresh fetch, browser TLS)
const nex = await get('https://nexdrive.beer/genxfm784776495503/', 'https://rogmovies.one/');
show('nexdrive.beer', nex, [
  'https?://[^"\'<>\\s]*filepress[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*vcloud[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*vegadrive[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*(?:hubcloud|gdflix|driveseed)[^"\'<>\\s]*',
]);

// 2. filepress (G-Drive label)
const fb = await get('https://filebee.xyz/file/6a99cd5387ebcb22d04d5a61', 'https://nexdrive.beer/');
show('filebee→filepress', fb, [
  'https?://[^"\'<>\\s]*drive\.google[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*googleusercontent[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*(?:driveusercontent|drivehub|gdlink)[^"\'<>\\s]*',
  'cookie|cf-challenge|just a moment',
  'href="([^"]*(?:download|dl|go|direct)[^"]*)"',
]);

// 3. vcloud
const vc = await get('https://vcloud.beer/kfagfjwuz7f1i_t', 'https://nexdrive.beer/');
show('vcloud.beer', vc, [
  'https?://[^"\'<>\\s]*googleusercontent[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*drive\.google[^"\'<>\\s]*',
  'https?://[^"\'<>\\s]*(?:worker|workers\.dev)[^"\'<>\\s]*',
  '<title>([^<]+)</title>',
  'href="([^"]*(?:download|dl|direct)[^"]*)"',
]);

// 4. vegadrive
const vd = await get('https://one.vegadrive.app/s/Nk6zyrnQlRm8YWSq8ZsOtztqdUcjhYAcism1b4wcrmj8jjoo', 'https://nexdrive.beer/');
show('vegadrive', vd, [
  'https?://[^"\'<>\\s]*googleusercontent[^"\'<>\\s]*',
  '<title>([^<]+)</title>',
  'href="([^"]*(?:download|dl|direct)[^"]*)"',
]);
