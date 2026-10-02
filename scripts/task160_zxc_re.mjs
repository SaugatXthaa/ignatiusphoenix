#!/usr/bin/env node
// Task 160 — zxcstream 10th token-route rotation RE.
// The 9th route /backend/gago now answers 405 (and old names 404 → 429 after
// retries). Methodology per Tasks 71-148: fetch the live embed page, walk the
// Next.js chunk list, locate post("/backend/<name>") in the app chunks, then
// re-verify SECRET + FIELD_MAP in the module chunk.
// Gentle on purpose: 1 embed-page GET + chunk GETs (static assets, not the
// rate-limited /backend POST endpoints).
// Usage: node scripts/task160_zxc_re.mjs

const BASE = 'https://player.zxcprime.xyz';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(20_000) });
  return { status: res.status, body: await res.text() };
}

// 1. embed page → chunk list
const page = await get(`${BASE}/embed/movie/27205`);
console.log('embed page:', page.status, page.body.length + 'b');
const chunks = [...new Set([...page.body.matchAll(/\/_next\/static\/[^"']+?\.js/g)].map((m) => m[0]))];
console.log('chunks:', chunks.length);

// 2. walk chunks for the token-route call
let routeChunk = null, route = null;
for (const c of chunks) {
  const r = await get(BASE + c).catch(() => null);
  if (!r || r.status !== 200) { console.log('  skip', c.split('/').pop(), r ? r.status : 'ERR'); continue; }
  const m = r.body.match(/post\(\s*"([^"]*backend[^"]*)"/) || r.body.match(/"([^"]*\/backend\/[^"]*)"/);
  if (m) {
    route = m[1];
    routeChunk = c;
    console.log(`ROUTE FOUND in ${c.split('/').pop()}: ${route}`);
    if (!/post\(/.test(r.body)) console.log('  (note: route string present without post( call)');
    break;
  }
}
if (!route) console.log('NO route string found in any chunk — site may be offline or fully restructured');

// 3. verify SECRET + FIELD_MAP module
let secretChunk = null;
for (const c of chunks) {
  const r = await get(BASE + c).catch(() => null);
  if (!r || r.status !== 200) continue;
  if (r.body.includes('23423653')) { secretChunk = c; console.log(`SECRET "23423653" present in ${c.split('/').pop()}`); break; }
}
if (!secretChunk) console.log('SECRET "23423653" NOT found in chunks — protocol may have rotated deeper');

// 4. FIELD_MAP shape from the secret chunk (hash-keyed body fields)
if (secretChunk) {
  const r = await get(BASE + secretChunk);
  const i = r.body.indexOf('23423653');
  console.log('--- secret chunk context ---');
  console.log(r.body.slice(Math.max(0, i - 1500), i + 300).replace(/\s+/g, ' ').slice(0, 2200));
}
console.log('SUMMARY:', JSON.stringify({ route, routeChunk: routeChunk && routeChunk.split('/').pop(), secretChunk: secretChunk && secretChunk.split('/').pop() }));
