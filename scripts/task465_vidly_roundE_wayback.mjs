#!/usr/bin/env node
// Task 465 Round E — Wayback Save-Page-Now as the vidly page relay.
// SPN crawls LIVE from archive.org IPs (not WAF-banned) and serves the fresh
// HTML — sealed+token must survive replay rewriting to be usable.
import { execFileSync } from 'child_process';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const rows = [];
function row(n, v) { const s = typeof v === 'string' ? v : JSON.stringify(v); rows.push(`${n.padEnd(52)} ${s}`); console.log(`${n.padEnd(52)} ${s}`); }

function curlBody(url, extra = [], maxMs = 60000) {
  const args = ['curl', '-sS', '-L', '--max-time', String(Math.ceil(maxMs / 1000)), '-w', '\n@@%{http_code}', ...extra, url];
  try { return execFileSync(args[0], args.slice(1), { encoding: 'utf8', timeout: maxMs + 10000, maxBuffer: 40 * 1024 * 1024 }); }
  catch (e) { return `ERR status=${e.status || ''} ${String(e.message || '').slice(0, 60)}`; }
}
function probe(name, url, extra = []) {
  const t0 = Date.now();
  const out = curlBody(url, ['-H', `User-Agent: ${UA}`, '-H', 'Accept: text/html,*/*', ...extra], 60000);
  const m = out.match(/@@(\d+)\s*$/);
  const status = m ? m[1] : '?';
  const body = out.replace(/@@\d+\s*$/, '');
  row(name, {
    ms: Date.now() - t0, status, bytes: body.length,
    next_f: body.includes('__next_f'),
    sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(body),
    token: /\\?"token\\?":\\?"[^"\\]{6,}\\?"/.test(body),
    is429: /Rate limit|too many requests/i.test(body.slice(0, 400)),
    head: body.slice(0, 70).replace(/\s+/g, ' '),
  });
  return body;
}

// E1: SPN of the vidly embed from sandbox — the full measurement
const b1 = probe('E1 SPN vidly embed (sandbox)', 'https://web.archive.org/save/https://vidly.pro/movie/27205');

// E1b: does the wayback-replayed HTML still carry the EXACT escaped shapes the engine regexes consume?
row('E1b sealed SSR field shape', /\\?"sealed\\?":\\?"v1\./.test(b1) ? 'YES' : 'no');
row('E1b token escaped shape', /\\?"token\\?":\\?"[^"\\]+\\?"/.test(b1) ? 'YES' : 'no');
const t1 = b1.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/);
const s1 = b1.match(/\\?"sealed\\?":\\?"(v1\.[A-Za-z0-9_\-]+)/);
if (t1 && s1) {
  // E2: can the ENGINE unseal the wayback-delivered payload? (byte-fidelity proof)
  try {
    const { unseal } = await import('/home/z/my-project/phoenix-analysis/src/nuvio/vidly.cjs');
    const payload = unseal(s1[1]);
    row('E2 wayback sealed unseals', { provider: payload.provider, servers: Array.isArray(payload.servers) ? payload.servers.length : 0, streams: Array.isArray(payload.streams) ? payload.streams.length : 0 });
  } catch (e) { row('E2 wayback sealed unseals', { err: String(e.message || e).slice(0, 90) }); }
}

// E3: SECOND SPN call back-to-back (rate-limit shape for the fan-out era)
probe('E3 SPN second call (back-to-back)', 'https://web.archive.org/save/https://vidly.pro/movie/1726');

// E4: SPN from PROD vantage (rate-limit by Render shared egress is the risk)
try {
  const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent('https://web.archive.org/save/https://vidly.pro/movie/27205')}&maxbytes=65536`, { signal: AbortSignal.timeout(90000) });
  const j = await r.json();
  const b = String(j.body || '');
  row('E4 prod SPN vidly embed', { status: j.status, bytes: j.length, sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(b), token: /\\?"token\\?":\\?"[^"\\]{6,}\\?"/.test(b), head: b.slice(0, 60).replace(/\s+/g, ' ') });
} catch (e) { row('E4 prod SPN vidly embed', { err: String(e.message || e).slice(0, 90) }); }
console.log('\nDONE Round E');
