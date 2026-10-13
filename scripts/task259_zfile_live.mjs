#!/usr/bin/env node
// Task 259 — driveseed zfile: fetch page → IMMEDIATELY probe the workers.dev link
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fileId = process.argv[2] || 'Q5mIMwrEnB6TU0DUhydy';

const r = await gotScraping({
  url: `https://driveseed.org/zfile/${fileId}`,
  headers: { 'user-agent': UA, referer: `https://driveseed.org/file/${fileId}`, accept: 'text/html,*/*;q=0.8' },
  timeout: { request: 25000 }, throwHttpErrors: false,
  headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
});
const b = String(r.body || '');
console.log('zfile:', r.statusCode, 'len=', b.length);
const m = b.match(/href="(https?:\/\/[a-z0-9.-]+\.workers\.dev[^"]+)"/i) || b.match(/(https?:\/\/[a-z0-9.-]+\.workers\.dev[^"' <]+)/i);
if (!m) { console.log('no workers link'); process.exit(1); }
const wurl = m[1].replace(/&amp;/g, '&');
console.log('workers:', wurl.slice(0, 110), '...');

// immediate range probe — same second
const t0 = Date.now();
try {
  const pr = await fetch(wurl, {
    headers: { 'user-agent': UA, range: 'bytes=0-63', referer: 'https://driveseed.org/' },
    signal: AbortSignal.timeout(20000),
  });
  console.log('PROBE:', pr.status, `+${Date.now() - t0}ms`, 'ct=', pr.headers.get('content-type'), 'cr=', pr.headers.get('content-range'), 'cl=', pr.headers.get('content-length'));
  const buf = Buffer.from(await pr.arrayBuffer());
  console.log('magic:', buf.subarray(0, 8).toString('hex'), JSON.stringify(buf.subarray(0, 16).toString('latin1')));
} catch (e) {
  console.log('PROBE ERR:', String(e.message || e).slice(0, 100));
}
process.exit(0);
