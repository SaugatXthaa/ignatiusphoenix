#!/usr/bin/env node
// Task 258 — multi-method probe arsenal for the honest-zero sources.
// User ask: "Try to fix honest zeros with multiple methods and for cf try
// using curl, got scraping and other methods and techniques."
//
// Methods per target:
//   curl-plain     — curl default fingerprint, SHORT_UA
//   curl-h2-chrome — curl --http2, full Chrome UA + browser header set
//   curl-tls12     — curl --tlsv1.2 --tls-max 1.2 (older-JA3 look)
//   got-scraping   — header-generator default browser fingerprint
//   got-chrome     — got-scraping pinned Chrome UA + sec-ch-ua set, http2
//
// Usage: node scripts/task258_arsenal.mjs <group>   (group = srl|cinefreak|reanime|anichan|movielinkbd|all)
import { gotScraping } from 'got-scraping';
import { execFile } from 'child_process';

const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SHORT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

function classify(status, body) {
  const b = (body || '').slice(0, 4000);
  if (status === 0) return 'ERR';
  if (/Just a moment|cf-challenge|challenge-platform|Enable JavaScript and cookies/.test(b)) return 'CF-CHALLENGE';
  if (/__turnstile|turnstile/i.test(b)) return 'TURNSTILE';
  if (b.trim().startsWith('{') || b.trim().startsWith('[')) return 'JSON';
  if (/<html|<!DOCTYPE/i.test(b)) return 'HTML';
  return `RAW(${body ? body.length : 0}B)`;
}

function curlFetch(url, { ua = SHORT_UA, h2 = false, tls12 = false, headers = {}, maxTime = 20, method = 'GET' } = {}) {
  return new Promise((resolve) => {
    const args = ['-sS', '--max-time', String(maxTime), '--compressed', '-w', '\\n__META__:%{http_code}:%{time_total}'];
    if (h2) args.push('--http2');
    if (tls12) args.push('--tlsv1.2', '--tls-max', '1.2');
    args.push('-H', `User-Agent: ${ua}`);
    args.push('-H', 'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
    args.push('-H', 'Accept-Language: en-US,en;q=0.9');
    for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
    if (method === 'POST') args.push('-X', 'POST');
    args.push(url);
    execFile('curl', args, { timeout: (maxTime + 10) * 1000, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && !stdout) return resolve({ status: 0, body: '', t: 0, note: String(err.message).slice(0, 80) });
      const m = stdout.match(/\n__META__:(\d+):([\d.]+)\s*$/);
      const status = m ? +m[1] : 0;
      const t = m ? +m[2] : 0;
      const body = stdout.replace(/\n__META__:[\d:.]+\s*$/, '');
      resolve({ status, body, t, note: err ? String(stderr).slice(0, 80) : '' });
    });
  });
}

async function gotFetch(url, { chrome = false, headers = {}, method = 'GET', body, timeout = 20000, http2 } = {}) {
  const t0 = Date.now();
  try {
    const hdrs = chrome
      ? {
          'user-agent': CHROME_UA,
          'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'accept-language': 'en-US,en;q=0.9',
          'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
          'sec-ch-ua-mobile': '?0',
          'sec-ch-ua-platform': '"Windows"',
          'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate',
          'sec-fetch-site': 'none', 'sec-fetch-user': '?1',
          'upgrade-insecure-requests': '1',
          ...headers,
        }
      : { 'user-agent': CHROME_UA, ...headers };
    const r = await gotScraping({
      url, method, body, headers: hdrs, throwHttpErrors: false,
      followRedirect: true, timeout: { request: timeout },
      https: { rejectUnauthorized: false },
      http2,
    });
    return { status: r.statusCode, body: typeof r.body === 'string' ? r.body : '', t: (Date.now() - t0) / 1000, note: '' };
  } catch (e) {
    return { status: 0, body: '', t: (Date.now() - t0) / 1000, note: String(e?.message || e).slice(0, 90) };
  }
}

async function methodSweep(label, url, { headers = {}, method = 'GET', body, skip = [] } = {}) {
  const methods = [
    ['curl-plain', () => curlFetch(url, { headers, method })],
    ['curl-h2-chrome', () => curlFetch(url, { ua: CHROME_UA, h2: true, headers, method })],
    ['curl-tls12', () => curlFetch(url, { ua: SHORT_UA, tls12: true, headers, method })],
    ['got-default', () => gotFetch(url, { headers, method, body })],
    ['got-chrome', () => gotFetch(url, { chrome: true, headers, method, body })],
  ].filter(([name]) => !skip.includes(name));
  console.log(`\n== ${label} ==\n   ${url}`);
  const out = [];
  for (const [name, fn] of methods) {
    const r = await fn();
    const cls = classify(r.status, r.body);
    const head = (r.body || '').replace(/\s+/g, ' ').slice(0, 100);
    console.log(`   ${name.padEnd(15)} ${String(r.status).padEnd(3)} ${r.t.toFixed(1)}s ${cls.padEnd(13)} ${r.note} ${cls === 'JSON' || cls.startsWith('RAW') ? head : ''}`);
    out.push({ method: name, status: r.status, cls, t: r.t, body: r.body });
  }
  return out;
}

const group = process.argv[2] || 'all';
const only = process.argv[3];

// ---------------- GROUP: speedracelight (cineby/videasy/videasyto/cinebyrocks) ----------------
if (group === 'srl' || group === 'all') {
  await methodSweep('SRL seed API', 'https://api.speedracelight.com/seed?mediaId=tt1375666');
  await methodSweep('SRL root', 'https://api.speedracelight.com/');
  await methodSweep('SRL alt-host probe: speedracelight.com', 'https://speedracelight.com/');
  await methodSweep('cineby site (check live API host)', 'https://cineby.pe/');
}

// ---------------- GROUP: cinefreak (Turnstile) ----------------
if (group === 'cinefreak' || group === 'all') {
  await methodSweep('cinefreak search-api (hop1)', 'https://cinefreak.net/search-api.php?q=inception&pg=1',
    { headers: { Referer: 'https://cinefreak.net/fast-search/?q=inception', Accept: 'application/json' } });
  await methodSweep('cinefreak root', 'https://cinefreak.net/');
  // cinecloud resolution host (hop3)
  await methodSweep('cinecloud root', 'https://cinecloud.site/');
  await methodSweep('cinecloud new5 root', 'https://new5.cinecloud.site/');
}

// ---------------- GROUP: reanime (CF on watch page) ----------------
if (group === 'reanime' || group === 'all') {
  await methodSweep('reanime site root', 'https://reanime.net/');
  // relays (the "other techniques" arm)
  await methodSweep('reanime via allorigins', 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://reanime.net/'));
  await methodSweep('reanime via codetabs', 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent('https://reanime.net/'));
}

// ---------------- GROUP: anichan (allanime CF 403) ----------------
if (group === 'anichan' || group === 'all') {
  await methodSweep('allanime api (graphql GET probe)', 'https://api.allanime.day/api?variables={"search":{"allowAdult":false,"allowUnknown":false,"query":"Frieren"},"limit":16}&extensions={}',
    { headers: { Referer: 'https://allanime.to', Origin: 'https://allanime.to' } });
  await methodSweep('allanime.to root', 'https://allanime.to/');
}

// ---------------- GROUP: movielinkbd (CF walls) ----------------
if (group === 'movielinkbd' || group === 'all') {
  await methodSweep('movielinkbd .pw search', 'https://7wjhad.movielinkbd.pw/search?q=inception', { headers: { Referer: 'https://7wjhad.movielinkbd.pw/' } });
  await methodSweep('movielinkbd .pw root', 'https://7wjhad.movielinkbd.pw/');
}

console.log('\n(done)');
