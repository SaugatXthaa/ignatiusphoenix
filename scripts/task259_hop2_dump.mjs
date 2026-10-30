#!/usr/bin/env node
// Task 259 — walk and dump the HOP2 page structure in detail
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', ...(opts.headers || {}) },
    timeout: { request: 30000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: opts.jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url };
}

const sidUrl = process.argv[2];
const jar = CookieJar ? new CookieJar() : null;

// hop0
const r0 = await grab(sidUrl, { jar });
const f0 = [...r0.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)][0];
const fm0 = f0[0].match(/<form[^>]*>/i)[0];
const act0 = (fm0.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || 'https://en.thenaukriadda.in/';
const ins0 = [...f0[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
console.log('hop0 ok');
await new Promise(r => setTimeout(r, 11000));

const r1 = await grab(new URL(act0, sidUrl).href, { method: 'POST', form: Object.fromEntries(ins0), jar, headers: { referer: sidUrl, 'content-type': 'application/x-www-form-urlencoded' } });
console.log('hop1:', r1.status, r1.body.length);
const f1 = [...r1.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)].map(f => f[0]).find(x => /_lp_/.test(x));
const fm1 = f1.match(/<form[^>]*>/i)[0];
const act1 = (fm1.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1];
const ins1 = [...f1.matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
console.log('hop1 form action:', act1);
await new Promise(r => setTimeout(r, 11000));

const r2 = await grab(new URL(act1, r1.url).href, { method: 'POST', form: Object.fromEntries(ins1), jar, headers: { referer: String(r1.url), 'content-type': 'application/x-www-form-urlencoded' } });
console.log('hop2:', r2.status, r2.body.length, 'title=', (r2.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
fs.writeFileSync('/home/z/my-project/phoenix-analysis/research/task256/task259_hop2.html', r2.body);

// structural markers
for (const pat of ['lp-stage', 'lp-timer', 'lp-btn', 'lp-s\\d', '_lp_', 'sid=', 'gofile', 'hubcloud', 'gdflix', 'driveseed', 'continue', 'Download', 'verify', 'robot']) {
  const re = new RegExp(pat, 'gi');
  const hits = [...r2.body.matchAll(re)].length;
  console.log(`  marker ${pat}: ${hits}`);
}
// form inventory
const forms = [...r2.body.matchAll(/<form[^>]*>[\s\S]*?<\/form>/gi)];
console.log('forms in hop2:', forms.length);
forms.forEach((f, i) => {
  const fm = f[0].match(/<form[^>]*>/i)[0];
  const ids = (fm.match(/id=["']([^"']+)["']/i) || [])[1] || '';
  const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || '';
  const names = [...f[0].matchAll(/name=["']([^"']+)["']/gi)].map(m => m[1]);
  console.log(`  form${i}: id=${ids} action=${String(act).slice(0, 70)} names=${names.join(',').slice(0, 80)}`);
});
process.exit(0);
