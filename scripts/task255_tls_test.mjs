#!/usr/bin/env node
// Task 255 — TLS-fingerprint discriminator: identical guest mint + signed-wt
// contents GET, but through got-scraping (Chrome TLS fingerprint) instead of
// curl. One contents call only (the per-IP contents limiter 429'd on call #2).
// Runs from the repo so got-scraping resolves.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';
import vm from 'node:vm';

const OUT = '/home/z/my-project/scripts/task255_out';
const UA_FULL = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOST = 'https://api-ap-hkg-1.gofile.io';
const CODE = (fs.existsSync(`${OUT}/e2e_code.txt`) && fs.readFileSync(`${OUT}/e2e_code.txt`, 'utf8').trim()) || '2mQuIL';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeSigner(ua) {
  const context = vm.createContext(Object.assign(Object.create(null), { __ua: ua }));
  vm.runInContext('this.navigator = { userAgent: String(this.__ua || \'\') }; this.location = { href: \'https://gofile.io/\' }; this.window = this; this.globalThis = this;', context, { timeout: 500 });
  vm.runInContext(fs.readFileSync(`${OUT}/live_wt.js`, 'utf8'), context, { timeout: 3000 });
  return async (token) => {
    context.__wtToken = String(token);
    return await vm.runInContext("Promise.resolve(typeof generateWT === 'function' ? generateWT(__wtToken) : null).then((v) => (v == null ? '' : String(v)))", context, { timeout: 3000 });
  };
}

async function main() {
  console.log('[code]', CODE);
  // 1. mint via got-scraping (browser TLS end-to-end)
  const mint = await gotScraping({
    url: `${HOST}/accounts`,
    method: 'POST',
    headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
    body: '{}',
    timeout: { request: 20000 },
    throwHttpErrors: false,
  });
  console.log('[mint] status', mint.statusCode, String(mint.body).slice(0, 150));
  const token = (() => { try { return JSON.parse(String(mint.body))?.data?.token || null; } catch { return null; } })();
  if (!token) { console.log('mint failed'); process.exit(1); }

  // 2. wt signed with the SAME UA
  const signer = makeSigner(UA_FULL);
  const wt = await signer(token);
  console.log('[wt] len', wt.length, 'head', wt.slice(0, 16) + '…');

  // 3. ONE contents call via got-scraping, site-style headers
  await sleep(2000);
  const r = await gotScraping({
    url: `${HOST}/contents/${CODE}?page=1&pageSize=100&sortField=name&sortDirection=1`,
    headers: {
      'Accept': 'application/json',
      'Authorization': `Bearer ${token}`,
      'X-Website-Token': wt,
      'X-BL': 'en-US',
      'Origin': 'https://gofile.io',
      'Referer': 'https://gofile.io/',
    },
    timeout: { request: 20000 },
    throwHttpErrors: false,
  });
  const body = String(r.body || '');
  console.log('[contents got-scraping] status', r.statusCode);
  console.log('[contents got-scraping] body', body.slice(0, 900));
  fs.writeFileSync(`${OUT}/e2e_gotscraping_contents.json`, body);
}

main().catch((e) => { console.error('crash:', e); process.exit(1); });
