#!/usr/bin/env node
// Task 259 — capture full HOP1 body + find the ladder submit mechanism
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: opts.jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url };
}

const sidUrl = process.argv[2];
const jar = CookieJar ? new CookieJar() : null;
const r0 = await grab(sidUrl, { jar });
const f0 = [...r0.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)][0];
const fm0 = f0[0].match(/<form[^>]*>/i)[0];
const act0 = (fm0.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || 'https://en.thenaukriadda.in/';
const ins0 = [...f0[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);

const r1 = await grab(new URL(act0, sidUrl).href, {
  method: 'POST', form: Object.fromEntries(ins0), jar,
  headers: { referer: sidUrl, 'content-type': 'application/x-www-form-urlencoded' },
});
fs.writeFileSync('/home/z/my-project/phoenix-analysis/research/task256/task259_hop1.html', r1.body);
console.log('saved hop1 body:', r1.body.length, 'B');

// find the _lp form region + surrounding 2KB
const idx = r1.body.indexOf('_lp_chain');
if (idx > -1) {
  console.log('--- _lp_chain region:');
  console.log(r1.body.slice(Math.max(0, idx - 1500), idx + 500));
}
process.exit(0);
