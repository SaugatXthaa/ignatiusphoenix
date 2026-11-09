#!/usr/bin/env node
// Task 500 — StreamHG /proxy hang: rung-isolation probe.
// ① replicate the Wishonly extractor's link extraction (embed → unpackEval →
//    links.hls4/hls3/hls2) from the SANDBOX egress;
// ② fetch the master with the EXACT gate shape (got-scraping, Range 0-1023,
//    no-redirect) — the known-good 257ms shape;
// ③ fetch the master with the plain-undici shape (Chrome UA + referer +
//    Range 0-131071) — the known-good rawfetch shape;
// ④ boot the addon locally and hit the LOCAL /proxy with the same fresh URL
//    (same-egress law holds locally) and dump the proxy logs.
// Run: node scripts/task500_wishonly_probe.mjs
import { spawn } from 'child_process';
const { gotScraping } = await import('got-scraping');

const EMBED = 'https://wishonly.site/e/h26bov0kud1a';
const PAGE_REFERER = 'https://lecteurvideo.com/';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
const ROOT = new URL('..', import.meta.url).pathname;
const PORT = 7338;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function unpackEval(src) {
  // minimal p,a,c,k,e,d unpacker (the extractor ships its own — replicate the
  // same shape for the probe; the card path uses src/extractor/Wishonly.js)
  const m = src.match(/eval\(function\(p,a,c,k,e,[dr]\)/);
  if (!m) return src;
  const pm = src.match(/}\('(.*)',(\d+),(\d+),'([^']*)'\.split\('\|'\)/);
  if (!pm) return src;
  let p = pm[1].replace(/\\\\/g, '\\').replace(/\\"/g, '"');
  const a = parseInt(pm[2]), c = parseInt(pm[3]);
  const k = pm[4].split('|');
  const re = new RegExp(`\\b\\w{${a}}?\\b`); // not needed — use the standard counter form
  return p.replace(/\b(\w+)\b/g, (w) => {
    const idx = parseInt(w, a);
    return (isNaN(idx) || idx >= k.length) ? w : k[idx];
  });
}

async function extractLinks() {
  const res = await gotScraping.get(EMBED, {
    headers: { 'User-Agent': BROWSER_UA, Referer: PAGE_REFERER, Accept: 'text/html,*/*' },
    timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
  });
  const body = res.body || '';
  console.log(`① embed: HTTP ${res.statusCode} bytes=${body.length}`);
  if (res.statusCode >= 400 || !body) throw new Error('embed unreachable');
  let links = {};
  if (/eval\(function\(p,a,c,k,e/.test(body)) {
    const unpacked = unpackEval(body);
    const m = unpacked.match(/var\s+links\s*=\s*(\{[^}]+\})/);
    if (m?.[1]) for (const pair of m[1].matchAll(/"(hls[234])"\s*:\s*"([^"]+)"/g)) links[pair[1]] = pair[2];
    if (!Object.keys(links).length) {
      const fm = unpacked.match(/file:\s*"([^"]+)"/);
      if (fm?.[1]) links.hls4 = fm[1];
    }
  }
  console.log(`① links: ${JSON.stringify(links)}`);
  if (!Object.keys(links).length) throw new Error('no hls links');
  return links;
}

async function gateShape(u) {
  const t0 = Date.now();
  try {
    const res = await gotScraping.get(u, {
      headers: { 'User-Agent': BROWSER_UA, Referer: PAGE_REFERER, Accept: '*/*', Range: 'bytes=0-1023' },
      timeout: { request: 12000 }, throwHttpErrors: false, http2: false, followRedirect: false,
    });
    const ct = String(res.headers['content-type'] || '');
    const head = String(res.body || '').slice(0, 40);
    console.log(`② gate shape: HTTP ${res.statusCode} ${Date.now() - t0}ms ct=${ct} bytes=${(res.body || '').length} head=${JSON.stringify(head)}`);
    return [200, 206].includes(res.statusCode);
  } catch (e) {
    console.log(`② gate shape: ERROR ${String(e?.message || e).slice(0, 80)} ${Date.now() - t0}ms`);
    return false;
  }
}

async function plainShape(u) {
  const t0 = Date.now();
  try {
    const ac = new AbortController();
    const tmr = setTimeout(() => ac.abort(), 12000);
    const res = await fetch(u, {
      headers: { 'User-Agent': BROWSER_UA, Referer: PAGE_REFERER, Accept: '*/*', Range: 'bytes=0-131071' },
      signal: ac.signal, redirect: 'follow',
    });
    const ab = await res.arrayBuffer();
    clearTimeout(tmr);
    console.log(`③ plain shape: HTTP ${res.status} ${Date.now() - t0}ms ct=${res.headers.get('content-type')} bytes=${ab.byteLength} head=${Buffer.from(ab.slice(0, 40)).toString().slice(0, 40)}`);
    return res.ok;
  } catch (e) {
    console.log(`③ plain shape: ERROR ${String(e?.message || e).slice(0, 80)} ${Date.now() - t0}ms`);
    return false;
  }
}

const links = await extractLinks();
const pick = links.hls4 || links.hls3 || links.hls2;
const finalUrl = new URL(pick, new URL(EMBED).origin);
console.log(`final URL: ${finalUrl.href.slice(0, 120)}`);
const g = await gateShape(finalUrl.href);
const p = await plainShape(finalUrl.href);
console.log(`gate=${g} plain=${p}`);

// ④ local /proxy on the SAME fresh URL (same-egress: the token bound to the
//    sandbox during ①/②; the local server fetches from the same sandbox)
console.log('\nbooting local addon for the /proxy leg…');
const srv = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'] });
const logs = [];
srv.stdout.on('data', (d) => logs.push(String(d)));
srv.stderr.on('data', (d) => logs.push(String(d)));
try {
  let ready = false;
  for (let i = 0; i < 90 && !ready; i++) {
    try { const r = await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) }); ready = r.ok; } catch { }
    if (!ready) await sleep(1000);
  }
  if (!ready) throw new Error('server not ready');
  const q = new URL('/proxy', BASE);
  q.searchParams.set('url', finalUrl.href);
  q.searchParams.set('referer', PAGE_REFERER);
  q.searchParams.set('hls', '1');
  console.log(`④ local /proxy: ${q.href.slice(0, 130)}`);
  const mark = logs.length;
  const t0 = Date.now();
  try {
    const pr = await fetch(q.href, { headers: { Range: 'bytes=0-131071', Accept: '*/*' }, signal: AbortSignal.timeout(75000) });
    const pb = await pr.arrayBuffer();
    console.log(`④ RESULT: HTTP ${pr.status} ${Date.now() - t0}ms bytes=${pb.byteLength} ct=${pr.headers.get('content-type')} head=${Buffer.from(pb.slice(0, 40)).toString().slice(0, 40)}`);
  } catch (e) {
    console.log(`④ RESULT: ERROR ${String(e?.message || e).slice(0, 90)} after ${Date.now() - t0}ms`);
  }
  console.log('── proxy logs ──');
  const since = logs.slice(mark).join('');
  const lines = since.split('\n').filter(l => /proxy|wishonly|upstream|retry|tier|fallback|HEAD|error/i.test(l));
  console.log(lines.slice(-30).join('\n') || '(none)');
} finally {
  srv.kill('SIGTERM');
}
