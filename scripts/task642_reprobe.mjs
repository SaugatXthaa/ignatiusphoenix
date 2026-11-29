#!/usr/bin/env node
// Task 642 verify — one-shot REPROBE of the 9 first-pass FAIL cards to separate
// transient (throttle / per-request flap / slow) from stable-dead upstreams.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
import { readFileSync } from 'node:fs';
const store = JSON.parse(readFileSync('/tmp/task642_matrix_cards.json', 'utf8'));

// the exact shape@host pairs that failed in the first pass
const TARGETS = [
  ['FRIEREN', 'direct', 'usa7-as09.shegu.net'],
  ['FRIEREN', 'proxy', 'dexter.pw'],
  ['COTW', 'direct', 'bcdn.hakunaymatata.com'],
  ['COTW', 'proxy', 'lightspeed.st'],
  ['COTW', 'proxy', 'nebula.bright67.online'],
  ['COTW', 'proxy', 'ru.ferb.st'],
  ['INCEPTION', 'direct', 'spring-flower-afad.terapiyo238.workers.dev'],
  ['INCEPTION', 'range-proxy', 'video-downloads.googleusercontent.com'],
];

function urlShape(s) {
  try {
    const u = new URL(s.url);
    if (u.pathname.startsWith('/range-proxy')) return 'range-proxy';
    if (u.pathname === '/proxy' || u.pathname.startsWith('/proxy/')) return 'proxy';
    if (u.pathname.startsWith('/dl/')) return 'dl';
    return 'direct';
  } catch { return 'bad'; }
}
function hostOf(s) {
  const u = String(s.url || '');
  try {
    const p = new URL(u);
    if (p.pathname.startsWith('/range-proxy') || p.pathname === '/proxy' || p.pathname.startsWith('/proxy/')) {
      const inner = p.searchParams.get('url') || ''; try { return new URL(inner).host; } catch { return '-'; }
    }
    return p.host;
  } catch { return '-'; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (const [title, shape, host] of TARGETS) {
  const card = (store[title]?.lastStreams || []).find((s) => urlShape(s) === shape && hostOf(s) === host);
  if (!card) { console.log(`MISS ${title}/${shape}@${host}`); continue; }
  const t0 = Date.now();
  try {
    const r = await fetch(card.url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023', Referer: 'https://ignatiusphoenix-7u20.onrender.com' }, redirect: 'manual', signal: AbortSignal.timeout(25000) });
    const buf = Buffer.from(await (await r.arrayBuffer()));
    const txt = buf.slice(0, 24).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    console.log(`REPROBE ${title}/${shape}@${host}: status=${r.status} bytes=${buf.length} first="${txt.slice(0, 20)}" wall=${Date.now() - t0}ms`);
  } catch (e) {
    console.log(`REPROBE ${title}/${shape}@${host}: ERR ${String(e?.message || e).slice(0, 50)} wall=${Date.now() - t0}ms`);
  }
  await sleep(500);
}
