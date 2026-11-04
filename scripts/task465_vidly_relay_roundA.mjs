#!/usr/bin/env node
// Task 465 — vidly/cineby Render-egress IP-lock deep probe (Round A: sandbox).
// Measures: direct vidly.pro embed + /api/sources + stream hosts from sandbox,
// plus every plausible family alternate domain (alive? same app?).
import { execFileSync } from 'child_process';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BROWSER = ['-H', `User-Agent: ${UA}`, '-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', '-H', 'Accept-Language: en-US,en;q=0.9', '-H', 'Sec-Fetch-Dest: document', '-H', 'Sec-Fetch-Mode: navigate', '-H', 'Sec-Fetch-Site: none', '-H', 'Upgrade-Insecure-Requests: 1'];
const APIH = ['-H', `User-Agent: ${UA}`, '-H', 'Accept: */*', '-H', 'Referer: https://vidly.pro/', '-H', 'Sec-Fetch-Dest: empty', '-H', 'Sec-Fetch-Mode: cors', '-H', 'Sec-Fetch-Site: same-origin'];

function curl(url, extra = [], max = 900) {
  const args = ['curl', '-sS', '-o', '/dev/null', '-w', '%{http_code} %{time_total}s %{size_download}B ip=%{remote_ip}', '--max-time', '15', ...extra, url];
  try { return execFileSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 20000 }).trim(); }
  catch (e) { return `ERR ${String(e.stdout || '').trim()} status=${e.status || ''}`; }
}
function curlBody(url, extra = [], max = 400000) {
  const args = ['curl', '-sS', '--max-time', '15', ...extra, url];
  try {
    return execFileSync(args[0], args.slice(1), { encoding: 'utf8', timeout: 20000, maxBuffer: 20 * 1024 * 1024 });
  } catch (e) { return `ERR status=${e.status || ''}`; }
}

const rows = [];
function row(name, val) { rows.push(`${name.padEnd(46)} ${val}`); console.log(`${name.padEnd(46)} ${val}`); }

// 1) baseline: vidly.pro embed (Inception tmdb 27205) from sandbox
row('A1 vidly.pro/movie/27205 (sandbox, browser hdrs)', curl('https://vidly.pro/movie/27205', BROWSER));
// 2) API surface without token (edge-level answer is what matters)
row('A2 vidly.pro/api/sources (sandbox, api hdrs)', curl('https://vidly.pro/api/sources?kind=movie&provider=edge&t=x&tmdb=27205', APIH));
// 3) root
row('A3 vidly.pro root', curl('https://vidly.pro/', BROWSER));

// 4) embed page actually carries the flight payload?
const html = curlBody('https://vidly.pro/movie/27205', BROWSER);
row('A4 embed body bytes', String(html.length));
row('A4b has __next_f flight', String(html.includes('__next_f')));
row('A4c has sealed v1.', /v1\.[A-Za-z0-9_\-]{20,}/.test(html) ? 'YES' : 'no');
const tok = html.match(/\\?"token\\?":\\?"([^"\\]+)\\?"/);
row('A4d token present', tok ? `YES (${tok[1].slice(0, 12)}…)` : 'no');
if (tok) {
  // 5) full API round from sandbox with a real token (provider=edge)
  const api = `https://vidly.pro/api/sources?kind=movie&provider=edge&t=${encodeURIComponent(tok[1])}&tmdb=27205`;
  const apiBody = curlBody(api, APIH);
  row('A5 api/sources w/ token (body head)', String(apiBody.slice(0, 80)).replace(/\n/g, ' '));
  row('A5b api body starts v1.', String(apiBody).trim().startsWith('v1.') ? 'YES' : `no (${String(apiBody).slice(0, 40)})`);
}

// 6) family alternates (DNS + root)
for (const h of ['vidly.to', 'vidly.net', 'vidly.io', 'vidly.org', 'vidly.cc', 'vidly.app', 'vidly.tv', 'vidly.link', 'vidly.site', 'www.vidly.pro', 'embed.vidly.pro', 'api.vidly.pro', 'cineby.by', 'cineby.me', 'vidly.pro.b-cdn.net']) {
  const r = curl(`https://${h}/`, BROWSER);
  row(`A6 ${h}`, r);
}
console.log('\nDONE Round A');
