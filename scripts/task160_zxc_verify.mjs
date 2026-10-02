#!/usr/bin/env node
// Task 160 — live verification of the 10th zxcstream token route
// (/backend/ohellnahhhh) with the exact 5-field body shape the provider uses.
// ONE attempt per base — gentle (backend 429s when hammered).
// Usage: node scripts/task160_zxc_verify.mjs

import crypto from 'node:crypto';

const SECRET = '23423653';
const FIELD_MAP = {
  id: 'a7f39c821d604e5b9c71f36e1547b',
  fToken: 'e83c4b719a52d3136052479c1635a',
  ts: '61d9a5274c8e3b29afd6384c291e6',
  path: '6b491e7253ad84d392e7561a9384c',
  mediaType: 'c285f91ab306d28147a35632e816b',
};
const ROUTE = '/backend/ohellnahhhh';
const BASES = ['https://player.zxcprime.xyz', 'https://player.zxcstream.xyz'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

const tmdbId = process.argv[2] || '27205'; // Inception
const type = process.argv[3] || 'movie';

async function post(url, body, referer) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/plain, */*', Origin: new URL(url).origin, Referer: referer, 'User-Agent': UA },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12_000),
    });
    const text = await res.text();
    return { status: res.status, text: text.slice(0, 200), ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, text: String(e?.message || e).slice(0, 100), ms: Date.now() - t0 };
  }
}

const idStr = String(tmdbId);
const pagePath = `/embed/${type === 'tv' ? 'tv' : 'movie'}/${idStr}`;
const ts = Date.now();
const fToken = crypto.createHash('sha512').update(`${ts}:${SECRET}:${idStr}`).digest('hex').slice(0, 64);
const body = {};
body[FIELD_MAP.id] = idStr;
body[FIELD_MAP.fToken] = fToken;
body[FIELD_MAP.ts] = ts;
body[FIELD_MAP.path] = BASES[0] + pagePath;
body[FIELD_MAP.mediaType] = type === 'tv' ? 'tv' : 'movie';

for (const base of BASES) {
  const r = await post(base + ROUTE, body, base + pagePath);
  console.log(`${base}${ROUTE} → HTTP ${r.status} (${r.ms}ms) ${r.text}`);
  if (r.status === 200) {
    try { const j = JSON.parse(r.text); console.log('TOKEN OK:', j.token ? `token=${String(j.token).slice(0, 16)}…` : '(no token field)', 'ts=' + j.ts); } catch {}
    break;
  }
  await new Promise((res) => setTimeout(res, 3000));
}
