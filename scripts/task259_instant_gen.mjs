#!/usr/bin/env node
// Task 259 — full instant generation: mfile POST → refetch file page → video-gen with url
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fileId = process.argv[2] || 'Q5mIMwrEnB6TU0DUhydy';
const jar = new CookieJar();

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, 'x-token': 'driveseed.org', accept: 'text/html,*/*;q=0.8', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
}

// 1. file page
const r0 = await grab(`https://driveseed.org/file/${fileId}`);
console.log('file:', r0.status, r0.body.length);

// 2. POST /mfile/{id} action=instant
const r1 = await grab(`https://driveseed.org/mfile/${fileId}`, {
  method: 'POST', form: { action: 'instant', key: fileId, action_token: '' },
  headers: { referer: `https://driveseed.org/file/${fileId}`, 'x-requested-with': 'XMLHttpRequest' },
});
console.log('mfile POST:', r1.status, r1.body.slice(0, 120));

// 3. refetch file page — extract video-gen anchors
const r2 = await grab(`https://driveseed.org/file/${fileId}`);
console.log('refetch:', r2.status, r2.body.length);
const cdn = (r2.body.match(/href="(https?:\/\/cdn\.video-gen\.xyz\/[^"]+)"/i) || [])[1];
const v2 = (r2.body.match(/href="(https?:\/\/instant\.video-gen\.xyz\/[^"]+)"/i) || [])[1];
console.log('cdn anchor:', cdn ? cdn.slice(0, 100) : 'none');

// 4. fetch cdn anchor — look for ?url= redirect or button
if (cdn) {
  const r3 = await grab(cdn, { headers: { referer: `https://driveseed.org/file/${fileId}` } });
  const finalUrl = String(r3.url);
  console.log('cdn fetch:', r3.status, 'final:', finalUrl.slice(0, 130));
  const urlParam = new URL(finalUrl, 'https://x').searchParams.get('url');
  if (urlParam) {
    console.log('*** ?url=', urlParam.slice(0, 120));
    const pr = await fetch(urlParam, { headers: { 'user-agent': UA, range: 'bytes=0-63' }, signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await pr.arrayBuffer());
    console.log(`*** PROBE ${pr.status} ct=${pr.headers.get('content-type')} cr=${pr.headers.get('content-range')} magic=${buf.subarray(0, 8).toString('hex')}`);
  } else {
    console.log('  page head:', r3.body.slice(0, 200).replace(/\s+/g, ' '));
    console.log('  has url param mention:', /getQueryParam\("url"\)/.test(r3.body));
  }
}
process.exit(0);
