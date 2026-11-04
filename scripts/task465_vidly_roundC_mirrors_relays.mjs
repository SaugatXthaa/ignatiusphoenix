#!/usr/bin/env node
// Task 465 Round C — mirror-host app-signature check + remaining relay candidates.
import { execFileSync } from 'child_process';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const rows = [];
function row(n, v) { const s = typeof v === 'string' ? v : JSON.stringify(v); rows.push(`${n.padEnd(52)} ${s}`); console.log(`${n.padEnd(52)} ${s}`); }

function curlBody(url, extra = []) {
  const args = ['curl', '-sS', '-L', '--max-time', '20', '-w', '\n@@%{http_code}', ...extra, url];
  try { return execFileSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 25000, maxBuffer: 30 * 1024 * 1024 }); }
  catch (e) { return `ERR status=${e.status || ''}`; }
}
function sig(name, host) {
  const out = curlBody(`https://${host}/movie/27205`, ['-H', `User-Agent: ${UA}`, '-H', 'Accept: text/html,*/*']);
  const m = out.match(/@@(\d+)$/);
  const status = m ? m[1] : '?';
  const body = out.replace(/@@\d+$/, '');
  row(`C1 ${host}`, { status, bytes: body.length, next_f: body.includes('__next_f'), sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(body), token: /\\?"token\\?":\\?"/.test(body), isVidlyApp: body.includes('vidly') && body.includes('__next_f') });
  return { status, body };
}

// C1: mirror hosts — same app?
const a = sig('vidly.tv', 'vidly.tv');
const b = sig('vidly.net', 'vidly.net');
const c = sig('cineby.me', 'cineby.me');

// C1b: if vidly.tv carries the app, try its API round with vidly.pro's token mint? tokens are host-bound probably; check token presence + API shape
for (const [nm, r] of [['vidly.tv', a], ['vidly.net', b], ['cineby.me', c]]) {
  if (r.status === '200' && r.body.includes('__next_f')) {
    const tok = r.body.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/);
    row(`C1b ${nm} token`, tok ? tok[1].slice(0, 16) : 'none');
    if (tok) {
      const api = curlBody(`https://${nm}/api/sources?kind=movie&provider=edge&t=${encodeURIComponent(tok[1])}&tmdb=27205`, ['-H', `User-Agent: ${UA}`, '-H', 'Referer: https://' + nm + '/', '-H', 'Accept: */*']);
      const st = (api.match(/@@(\d+)$/) || [])[1];
      const bd = api.replace(/@@\d+$/, '');
      row(`C1b ${nm} api round`, { status: st, head: bd.slice(0, 60).replace(/\n/g, ' '), startsV1: bd.trim().startsWith('v1.') });
    }
  }
}

// C2: jina reader (html return) from sandbox
{
  const t0 = Date.now();
  try {
    const r = await fetch('https://r.jina.ai/https://vidly.pro/movie/27205', { headers: { 'User-Agent': UA, 'X-Return-Format': 'html' }, signal: AbortSignal.timeout(40000) });
    const t = await r.text();
    row('C2 r.jina.ai html mode', { ms: Date.now() - t0, status: r.status, bytes: t.length, next_f: t.includes('__next_f'), sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(t), head: t.slice(0, 90).replace(/\s+/g, ' ') });
  } catch (e) { row('C2 r.jina.ai html mode', { err: String(e.message || e).slice(0, 90) }); }
}

// C3: corsproxy.io with Origin header
{
  const t0 = Date.now();
  try {
    const r = await fetch('https://api.corsproxy.io/?url=' + encodeURIComponent('https://vidly.pro/movie/27205'), { headers: { 'User-Agent': UA, 'Origin': 'https://vidly.pro', 'Accept': 'text/html,*/*' }, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    row('C3 corsproxy.io +Origin', { ms: Date.now() - t0, status: r.status, bytes: t.length, sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(t), head: t.slice(0, 80).replace(/\s+/g, ' ') });
  } catch (e) { row('C3 corsproxy.io +Origin', { err: String(e.message || e).slice(0, 90) }); }
}

// C4: cors.lol re-measure + allorigins /get variant + whateverorigin
for (const [nm, u] of [
  ['cors.lol', 'https://api.cors.lol/?url=' + encodeURIComponent('https://vidly.pro/movie/27205')],
  ['allorigins /get', 'https://api.allorigins.win/get?url=' + encodeURIComponent('https://vidly.pro/movie/27205')],
]) {
  const t0 = Date.now();
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
    const t = await r.text();
    row(`C4 ${nm}`, { ms: Date.now() - t0, status: r.status, bytes: t.length, sealed: /v1\.[A-Za-z0-9_\-]{20,}/.test(t) });
  } catch (e) { row(`C4 ${nm}`, { err: String(e.message || e).slice(0, 90) }); }
}

// C5: prod IPv6 egress check (api6.ipify.org answers with an IPv6 addr if v6 egress exists; errors otherwise)
const t0 = Date.now();
try {
  const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent('https://api6.ipify.org/')}&maxbytes=512`, { signal: AbortSignal.timeout(40000) });
  const j = await r.json();
  row('C5 prod IPv6 egress (api6.ipify)', { ms: Date.now() - t0, status: j.status, body: String(j.body || '').slice(0, 60), err: j.error });
} catch (e) { row('C5 prod IPv6 egress (api6.ipify)', { err: String(e.message || e).slice(0, 90) }); }
// C5b: prod ipv4 echo for contrast
try {
  const r = await fetch(`${PROD}/debug/rawfetch?url=${encodeURIComponent('https://api4.ipify.org/')}&maxbytes=512`, { signal: AbortSignal.timeout(40000) });
  const j = await r.json();
  row('C5b prod IPv4 egress (api4.ipify)', { status: j.status, body: String(j.body || '').slice(0, 60) });
} catch (e) { row('C5b prod IPv4 egress (api4.ipify)', { err: String(e.message || e).slice(0, 90) }); }
console.log('\nDONE Round C');
