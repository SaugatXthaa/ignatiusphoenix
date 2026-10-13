#!/usr/bin/env node
// Task 259 — anichan CF bypass matrix: every transport × endpoint class
import { gotScraping } from 'got-scraping';
import { execSync } from 'child_process';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function curlProbe(label, url, extraHeaders = []) {
  try {
    const hdrs = ['-A', UA, ...extraHeaders.flatMap(h => ['-H', h])];
    const out = execSync(`curl -sS --max-time 15 -o /tmp/ac_probe.html -w '%{http_code}|%{size_download}' ${hdrs.map(h => `'${h}'`).join(' ')} '${url}' 2>&1`, { shell: '/bin/bash', timeout: 20000 }).toString();
    const [code, size] = out.trim().split('|');
    let marker = '';
    try {
      const b = require('fs').readFileSync('/tmp/ac_probe.html', 'utf8');
      if (/Just a moment|challenge-platform|cf-chl/i.test(b)) marker = 'CF-CHALLENGE';
      else if (/(blocked|attention required|access denied)/i.test(b)) marker = 'BLOCKED';
      else if (/<html/i.test(b)) marker = 'HTML-' + b.length;
      else marker = b.slice(0, 60).replace(/\s+/g, ' ');
    } catch { /* */ }
    console.log(`  curl ${label}: ${code} ${size}B ${marker}`);
  } catch (e) {
    console.log(`  curl ${label}: ERR ${String(e.message).slice(0, 70)}`);
  }
}

async function gsProbe(label, url, opts = {}) {
  try {
    const r = await gotScraping({
      url, headers: { 'user-agent': UA, ...(opts.headers || {}) },
      timeout: { request: 15000 }, throwHttpErrors: false,
      followRedirect: false,
      headerGeneratorOptions: opts.hgo || { browsers: ['chrome'], devices: ['desktop'] },
      http2: opts.http2,
    });
    const b = String(r.body || '');
    let marker = '';
    if (/Just a moment|challenge-platform|cf-chl/i.test(b)) marker = 'CF-CHALLENGE';
    else if (/(blocked|attention required|access denied)/i.test(b)) marker = 'BLOCKED';
    else if (/<html/i.test(b)) marker = 'HTML-' + b.length;
    else marker = b.slice(0, 60).replace(/\s+/g, ' ');
    console.log(`  gs ${label}: ${r.statusCode} ${b.length}B ${marker}`);
  } catch (e) {
    console.log(`  gs ${label}: ERR ${String(e.message || e).slice(0, 70)}`);
  }
}

// 1. the site root — is the CF wall still up?
console.log('== anichan.to root ==');
curlProbe('plain', 'https://anichan.to/');
curlProbe('h2', 'https://anichan.to/', ['--http2']);
curlProbe('tls12', 'https://anichan.to/', ['--tlsv1.2']);
curlProbe('full-browser-hdrs', 'https://anichan.to/', ['accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8', 'accept-language: en-US,en;q=0.9', 'sec-fetch-dest: document', 'sec-fetch-mode: navigate', 'sec-fetch-site: none', 'upgrade-insecure-requests: 1']);
await gsProbe('chrome-default', 'https://anichan.to/');
await gsProbe('firefox', 'https://anichan.to/', { hgo: { browsers: ['firefox'], devices: ['desktop'] } });

// 2. the API endpoints the source uses — often a DIFFERENT CF policy class
console.log('== anichan.to/api/watch/session (POST) ==');
curlProbe('session-post', 'https://anichan.to/api/watch/session', ['-X', 'POST', '-H', 'Content-Type: application/json', '-H', 'Origin: https://anichan.to', '-H', 'Referer: https://anichan.to/', '--data-raw', '{"token":""}']);
curlProbe('session-post-h2', 'https://anichan.to/api/watch/session', ['-X', 'POST', '--http2', '-H', 'Content-Type: application/json', '-H', 'Origin: https://anichan.to', '--data-raw', '{"token":""}']);
await gsProbe('session-post', 'https://anichan.to/api/watch/session', { headers: { 'content-type': 'application/json', origin: 'https://anichan.to', referer: 'https://anichan.to/' }, http2: true });

// 3. possible mirrors / alternate hosts
console.log('== alternates ==');
for (const host of ['anichan.net', 'anichan.app', 'www.anichan.to', 'allanime.day', 'api.allanime.day']) {
  try {
    const dns = execSync(`getent hosts ${host} 2>/dev/null | head -1`, { shell: '/bin/bash', timeout: 8000 }).toString().trim();
    console.log(`  DNS ${host}: ${dns || 'NXDOMAIN'}`);
  } catch { console.log(`  DNS ${host}: NXDOMAIN`); }
  curlProbe(host, `https://${host}/`);
}
process.exit(0);
