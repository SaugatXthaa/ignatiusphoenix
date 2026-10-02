#!/usr/bin/env node
// Task 160 — primeshows "Quick check" challenge replication experiment.
// Chain: challenge page → __hvtok=1&s=1 (seed JSON) → SHA-256 PoW →
// __hvtok=1&seed&n (token + Set-Cookie) → real watch page with SRV_MAP.
// UA fixed to the addon's BROWSER_HEADERS UA across all requests.
// Usage: node scripts/task160_primeshows_re.mjs [path]
//   default path: /watch/movie/27205 (Inception)

import crypto from 'node:crypto';

const BASE = 'https://primeshows.gd';
const PATH = process.argv[2] || '/watch/movie/27205';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

const jar = new Map();
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
function absorb(res) {
  const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const c of set) {
    const [pair] = c.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return set;
}

async function get(url, label) {
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Cookie: cookieHeader(), Accept: '*/*' },
    redirect: 'manual',
    signal: AbortSignal.timeout(20_000),
  });
  const set = absorb(res);
  const body = await res.text();
  console.log(`${label}: HTTP ${res.status} ${body.length}b ${((Date.now() - t0) / 1000).toFixed(1)}s setCookie=[${set.map(c => c.split(';')[0]).join(' | ')}] loc=${res.headers.get('location') || '-'}`);
  return { res, body };
}

// Step 1: challenge page
const s1 = await get(BASE + PATH, '1.challenge');
const isChallenge = /Quick check/.test(s1.body) && /__hvtok/.test(s1.body);
console.log('   challenge detected:', isChallenge, '| cookies now:', cookieHeader() || '(none)');

// Step 2: seed JSON (browser sends ck() cookies first)
jar.set('hv', '1'); jar.set('hv2', '1');
const z1 = Math.random().toString(36).slice(2);
const s2 = await get(`${BASE}${PATH}?__hvtok=1&s=1&r=0&z=${z1}`, '2.seed');
console.log('   body:', s2.body.slice(0, 200));
let seed = '', bits = 0;
try { const j = JSON.parse(s2.body); seed = String(j.seed || ''); bits = +j.bits || 0; console.log('   seed:', seed.slice(0, 24) + '…', 'bits:', bits, 'c:', j.c); } catch {}

// Step 3: PoW
let n = 0, sv = 0;
if (seed && bits > 0) {
  const target = Math.pow(2, 32 - bits);
  const t0 = Date.now();
  for (let i = 1; i <= 5_000_000; i++) {
    const h = crypto.createHash('sha256').update(`${seed}:${i}`).digest();
    if (h.readUInt32BE(0) < target) { n = i; sv = 1; break; }
  }
  console.log(`3.pow: n=${n} in ${Date.now() - t0}ms (expected ~${Math.pow(2, bits)} hashes)`);
}

// Step 4: submit → token + Set-Cookie
const z2 = Math.random().toString(36).slice(2);
const q = sv ? `seed=${encodeURIComponent(seed)}&n=${n}` : 'nc=1';
const s4 = await get(`${BASE}${PATH}?__hvtok=1&${q}&r=0&z=${z2}`, '4.submit');
console.log('   token-body:', s4.body.slice(0, 80), '| cookies now:', cookieHeader());

// Step 5: reload real page
const s5 = await get(BASE + PATH, '5.realpage');
const html = s5.body;
console.log('   len:', html.length, '| SRV_MAP:', /SRV_MAP\s*=\s*\{/.test(html), '| playerFrame:', /playerFrame/.test(html), '| still-challenge:', /Quick check/.test(html));
const m = html.match(/SRV_MAP\s*=\s*(\{[^}]+\})/);
if (m) {
  try {
    const map = JSON.parse(m[1].replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
    console.log('   SRV_MAP servers:', Object.keys(map).length, '→', Object.keys(map).join(','));
    for (const [k, v] of Object.entries(map).slice(0, 3)) console.log(`     ${k}: ${String(v).slice(0, 90)}`);
  } catch (e) { console.log('   SRV_MAP parse fail:', e.message); }
}
console.log('VERDICT:', /SRV_MAP|playerFrame/.test(html) ? 'SOLVED — replicable' : 'NOT SOLVED');
