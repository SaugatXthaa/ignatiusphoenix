#!/usr/bin/env node
// Task 259 — extract the linkpilot_decryptor theme JS from a ladder page
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));
const jar = CookieJar ? new CookieJar() : null;

// hop0 → hop1
const r0 = await grab(sidUrl, { jar });
const f0 = [...r0.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)][0];
const fm0 = f0[0].match(/<form[^>]*>/i)[0];
const act0 = (fm0.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || 'https://en.thenaukriadda.in/';
const ins0 = [...f0[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
console.log('HOP0 ok, posting to', act0);

const r1 = await grab(new URL(act0, sidUrl).href, {
  method: 'POST', form: Object.fromEntries(ins0), jar,
  headers: { referer: sidUrl, 'content-type': 'application/x-www-form-urlencoded' },
});
console.log('HOP1:', r1.status, 'len=', r1.body.length);

// dump ALL inline scripts (full), save to file for reading
const scripts = [...r1.body.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
console.log('inline scripts:', scripts.length, 'sizes:', scripts.map(s => s.length).join(','));
const big = scripts.filter(s => s.length > 2000);
big.forEach((s, i) => {
  const fn = `/home/z/my-project/phoenix-analysis/research/task256/task259_theme_js_${i}.js`;
  fs.writeFileSync(fn, s);
  console.log('saved script', i, s.length, 'B →', fn);
});

// external scripts too
const exts = [...r1.body.matchAll(/<script[^>]*src=["']([^"']+)["'][^>]*>/gi)].map(m => m[1]);
console.log('external scripts:', exts);
process.exit(0);
