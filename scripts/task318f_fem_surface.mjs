// Task 318f — fem gateway surface discovery (what aether.ist's own frontend calls)
import { writeFileSync } from 'node:fs';
const JWT = 'eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJpYXQiOjE3OTI3MDAxMjIsIm5iZiI6MTc5MjcwMDEyMiwiZXhwIjoxODIzODA0MTQyLCJkYXRhIjp7InVpZCI6MTcxMDMzMCwidG9rZW4iOiI5Y2RmMTgxMWVlYzRiZGU1ZDBiM2I4NmI0MzE1MGM2ZCJ9fQ.S-c_OPZ1ObH13BC_xpej1BiFCBspgu-sQWs5i4s4';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const out = { at: new Date().toISOString() };

async function probe(url, opts = {}) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(15000), redirect: opts.redirect || 'follow' });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch {}
    const shape = j ? Object.keys(j).slice(0, 12) : undefined;
    return { status: r.status, json: !!j, shape, snippet: j ? JSON.stringify(j).slice(0, 300) : txt.slice(0, 120).replace(/\s+/g, ' ') };
  } catch (e) { return { error: e.message }; }
}

const routes = [
  ['/movie/4059', {}],
  ['/movie/4059?uid=1710330', {}],
  ['/movie/4059?token=' + JWT, {}],
  ['/home', {}],
  ['/info/movie/4059', {}],
  ['/sources/movie/4059', {}],
  ['/play/movie/4059', {}],
  ['/tv/94605-1-1', {}],
  ['/sub/movie/4059', {}],
  ['/subtitle/movie/4059', {}],
];
out.fem = [];
for (const [path, o] of routes) {
  const r = await probe('https://fembox.aether.cx' + path, o);
  out.fem.push({ path, ...r });
  console.log(path.padEnd(28), JSON.stringify(r).slice(0, 220));
}

// aether.ist frontend bundle — find what it calls
try {
  const r = await fetch('https://aether.ist/', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
  const html = await r.text();
  const api = [...new Set((html.match(/https?:\/\/[a-z0-9.-]+\/[a-z0-9/_-]*/gi) || []).filter(u => /api|fem|play|source/i.test(u)))].slice(0, 15);
  out.aetherFrontendUrls = api;
  console.log('aether.ist urls:', JSON.stringify(api));
} catch (e) { out.aetherFrontendUrls = { error: e.message }; }

writeFileSync('/tmp/task318f_fem_surface.json', JSON.stringify(out, null, 2));
console.log('DONE');
