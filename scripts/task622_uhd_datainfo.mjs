// Task 622 — decode the new thenaukriadda data-info targets
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const H = { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' };

async function get(url, opts = {}) {
  const r = await guardedProbeFetch(url, { headers: { ...H, ...(opts.headers || {}) }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  const body = await r.text();
  return { status: r.status, url: r.url, body };
}

const sid = 'YTZTdjRtM0xiTk1CN0pKQ1A4cmNpN24vREpXT25Sa3lwNzRTUTROTEtDR3o0ZlJ1amNNdkxIMEJYaU9TWURINA==';
let res = await get(`https://en.thenaukriadda.in/?sid=${sid}`, { headers: { Referer: 'https://uhdmovies.ceo/' } });
const f = res.body.match(/<form id="lp[^"]*"[^>]*action="([^"]+)"/);
const fields = {};
for (const mm of res.body.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"/g)) fields[mm[1]] = mm[2];
res = await get(f[1], { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: res.url } });
const b = res.body;

// dump every element with data-info / data-time / data-shares
const tagRe = /<([a-z]+)[^>]*data-(?:info|time|shares)="([^"]{1,300})"[^>]*>/gi;
const rows = [...b.matchAll(tagRe)].map(m => ({ tag: m[1], attr: m[0].slice(0, 220) }));
console.log('data-bearing tags:', rows.length);
rows.slice(0, 10).forEach(r => console.log(' ', r.attr.replace(/\s+/g, ' ').slice(0, 200)));

// decode data-info values
const infos = [...b.matchAll(/data-info="([^"]+)"/g)].map(m => m[1]);
for (const i of [...new Set(infos)].slice(0, 6)) {
  try { console.log('decoded:', Buffer.from(i, 'base64').toString('utf8').slice(0, 200)); }
  catch (e) { console.log('decode fail', e.message); }
}

// the cookie-setting JS: dump context around document.cookie
const ci = b.indexOf('document.cookie=b+"="');
if (ci >= 0) console.log('cookie JS ctx:', b.slice(Math.max(0, ci - 400), ci + 200).replace(/\s+/g, ' ').slice(0, 700));
