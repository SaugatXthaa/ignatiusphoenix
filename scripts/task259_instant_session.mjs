#!/usr/bin/env node
// Task 259 — driveseed full leg test with cookie session: file → instant/v2/zfile
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fileId = process.argv[2] || 'Q5mIMwrEnB6TU0DUhydy';
const jar = new CookieJar();

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET',
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
}

// 1. file page (sets any session cookies)
const r0 = await grab(`https://driveseed.org/file/${fileId}`);
console.log('file:', r0.status, 'len=', r0.body.length);
const inst = (r0.body.match(/href="(https?:\/\/cdn\.video-gen\.xyz\/[^"]+)"/i) || [])[1];
const instV2 = (r0.body.match(/href="(https?:\/\/instant\.video-gen\.xyz\/[^"]+)"/i) || [])[1];
console.log('instant:', inst ? inst.slice(0, 90) : 'none');
console.log('v2:', instV2 ? instV2.slice(0, 90) : 'none');

// 2. probe instant with session + referer
for (const [label, u] of [['instant', inst], ['v2', instV2]]) {
  if (!u) continue;
  const pr = await grab(u, { headers: { referer: `https://driveseed.org/file/${fileId}` } });
  console.log(`\n${label}: ${pr.status} len=${pr.body.length} ct=${pr.headers['content-type']}`);
  console.log('  head:', pr.body.slice(0, 160).replace(/\s+/g, ' '));
  if (pr.status === 200 && pr.body.length > 1000) {
    // page? extract scripts
    const forms = [...pr.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)];
    console.log('  forms:', forms.length);
    const scripts = [...pr.body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(s => /fetch|location|download|token/i.test(s));
    scripts.slice(0, 3).forEach((s, i) => console.log(`  script${i}:`, s.replace(/\s+/g, ' ').slice(0, 300)));
  }
}
process.exit(0);
