#!/usr/bin/env node
// Task 259 — driveseed /r?key&id → file page → direct URL
import { gotScraping } from 'got-scraping';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET',
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', referer: opts.referer || 'https://en.thenaukriadda.in/', ...(opts.headers || {}) },
    timeout: { request: 30000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
}

const url = process.argv[2];
console.log('URL:', url.slice(0, 110));
// decode b64 params
try {
  const u = new URL(url);
  for (const [k, v] of u.searchParams) {
    try { console.log(`param ${k}:`, Buffer.from(v, 'base64').toString('utf8').slice(0, 120)); }
    catch { console.log(`param ${k}: (b64 fail)`); }
  }
} catch { /* */ }

let r = await grab(url);
console.log('\nR1:', r.status, String(r.url).slice(0, 100), 'len=', r.body.length, 'title=', (r.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);

// js redirects
const locs = [...r.body.matchAll(/(?:window\.location(?:\.replace\(|\.(?:href|assign)\s*=\s*)|location\.href\s*=\s*)["'`]([^"'`]+)["'`]/g)].map(m => m[1]);
console.log('js-redirects:', locs.slice(0, 3));
if (locs.length) {
  const next = new URL(locs[0], r.url).href;
  r = await grab(next, { referer: String(r.url) });
  console.log('\nR2:', r.status, String(r.url).slice(0, 100), 'len=', r.body.length, 'title=', (r.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
}

// structural markers
for (const pat of ['Resume Cloud', 'Instant Download', 'Worker Bot', 'window\\.location', 'workers\\.dev', 'r2\\.dev', 'googleusercontent', '\\.mp4', '\\.mkv', 'Size\\s*:', 'Name\\s*:', 'gofile', 'token']) {
  const re = new RegExp(pat, 'gi');
  const hits = [...r.body.matchAll(re)].length;
  if (hits) console.log(`  marker ${pat}: ${hits}`);
}
try { fs.writeFileSync('/home/z/my-project/phoenix-analysis/research/task256/task259_driveseed.html', r.body); } catch { /* */ }
// forms
const forms = [...r.body.matchAll(/<form[^>]*>[\s\S]*?<\/form>/gi)];
console.log('forms:', forms.length);
forms.slice(0, 6).forEach((f, i) => {
  const fm = f[0].match(/<form[^>]*>/i)[0];
  const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || '';
  const names = [...f[0].matchAll(/name=["']([^"']+)["']/gi)].map(m => m[1]);
  console.log(`  form${i}: action=${String(act).slice(0, 80)} names=${names.join(',').slice(0, 80)}`);
});
// anchors
const anchors = [...new Set([...r.body.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m => `${m[2].replace(/<[^>]+>/g, '').trim().slice(0, 30)} → ${m[1]}`))];
console.log('anchors:');
anchors.slice(0, 14).forEach(a => console.log('  ', a.slice(0, 130)));
process.exit(0);
