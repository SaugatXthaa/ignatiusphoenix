#!/usr/bin/env node
// Task 259 — complete ladder: hop2 → cookie+lp_go → FINAL page
import { gotScraping } from 'got-scraping';
import zlib from 'zlib';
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
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
}

function inflate(v) {
  try { return zlib.inflateSync(Buffer.from(v, 'base64')).toString('utf8'); }
  catch (e) { return 'FAIL:' + e.message.slice(0, 50); }
}

const sidUrl = process.argv[2];
const jar = CookieJar ? new CookieJar() : null;
const t0 = Date.now();

// hop0 → POST
const r0 = await grab(sidUrl, { jar });
const f0 = [...r0.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)][0];
const act0 = ((f0[0].match(/<form[^>]*>/i)[0].match(/action=["']?([^"'>\s]*)["']?/i)) || [])[1] || 'https://en.thenaukriadda.in/';
const ins0 = [...f0[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
await new Promise(r => setTimeout(r, 11000));

const r1 = await grab(new URL(act0, sidUrl).href, { method: 'POST', form: Object.fromEntries(ins0), jar, headers: { referer: sidUrl, 'content-type': 'application/x-www-form-urlencoded' } });
console.log('hop1:', r1.status, r1.body.length, `+${((Date.now() - t0) / 1000).toFixed(0)}s`);

const f1 = [...r1.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)].map(f => f[0]).find(x => /_lp_/.test(x));
const act1 = ((f1.match(/<form[^>]*>/i)[0].match(/action=["']?([^"'>\s]*)["']?/i)) || [])[1];
const ins1 = [...f1.matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
await new Promise(r => setTimeout(r, 11000));

const r2 = await grab(new URL(act1, r1.url).href, { method: 'POST', form: Object.fromEntries(ins1), jar, headers: { referer: String(r1.url), 'content-type': 'application/x-www-form-urlencoded' } });
console.log('hop2:', r2.status, r2.body.length, `+${((Date.now() - t0) / 1000).toFixed(0)}s`);

// stage2 contract: cookie name/value + lp_go href from the inline script
const cookieM = r2.body.match(/sc\("([^"]+)"\s*,\s*"([^"]+)"\s*,\s*(\d+)\)/);
const goM = r2.body.match(/bg\.setAttribute\('href'\s*,\s*"([^"]+)"/) || r2.body.match(/lp_go=lp-[a-z0-9]+/i);
if (!cookieM || !goM) {
  console.log('STAGE2 MISSING: cookie=', !!cookieM, 'go=', !!goM);
  process.exit(1);
}
const ckName = cookieM[1];
const ckVal = cookieM[2].replace(/\\\//g, '/');
const goUrl = goM[1] || goM[0];
console.log('cookie:', ckName, 'val-len:', ckVal.length, '(inflates:', inflate(ckVal).slice(0, 80), ')');
console.log('goUrl:', goUrl);

// set cookie manually in the jar
const base = new URL(r2.url).origin;
await jar.setCookie(`${ckName}=${ckVal}; Path=/; Domain=${new URL(base).hostname}`, base);

// FINAL hop
const finalUrl = new URL(goUrl, base).href;
const r3 = await grab(finalUrl, { jar, headers: { referer: String(r2.url) } });
console.log(`\nFINAL: ${r3.status} ${String(r3.url).slice(0, 90)} len=${r3.body.length} +${((Date.now() - t0) / 1000).toFixed(0)}s`);
console.log('title:', (r3.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
console.log('location hdr:', r3.headers.location || 'none');
fs.writeFileSync('/home/z/my-project/phoenix-analysis/research/task256/task259_final.html', r3.body);

const fam = r3.body.match(/(hubcloud\.[a-z]+|hubdrive\.[a-z]+|gdflix\.[a-z]+|driveseed\.[a-z]+|gofile\.io\/|pixeldrain\.com|hubcdn\.[a-z]+|1fichier\.com|vikingfile\.com|karfile\.com|ranoz\.gg|krakenfiles\.com|urlflix\.xyz|workers\.dev|r2\.dev|googleusercontent\.com|video-leech\.pro)/i);
console.log('FAMILY:', fam ? fam[1] : 'none');
if (fam) {
  const idx = r3.body.search(fam[0]);
  console.log('ctx:', r3.body.slice(Math.max(0, idx - 250), idx + 300).replace(/\s+/g, ' ').slice(0, 500));
}
const anchors = [...new Set([...r3.body.matchAll(/<a[^>]*href=["']([^"']+)["']/gi)].map(m => m[1]))].filter(u => /^https?:\/\//.test(u) && !/thenaukriadda|vidverto|gmpg|wp-|gravatar|google|fonts/i.test(u));
console.log('outbound anchors:', anchors.length);
anchors.slice(0, 10).forEach(u => console.log('  ', u.slice(0, 120)));
process.exit(0);
