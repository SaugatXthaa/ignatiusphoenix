// Task 622 — inspect the new thenaukriadda interstitial body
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
console.log('form fields:', JSON.stringify(fields), 'action', f && f[1]);

res = await get(f[1], { method: 'POST', body: new URLSearchParams(fields).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: res.url } });
const b = res.body;
console.log('POST resp status', res.status, 'len', b.length, 'url', res.url);

// hunt for redirect markers
for (const pat of [ /driveseed[^"'<>\s]*/gi, /hubcloud[^"'<>\s]*/gi, /window\.location[^;]{0,120}/g, /meta[^>]*refresh[^>]{0,160}/gi, /lp_go[^"'<>\s]{0,60}/gi, /sc\([^)]{0,80}\)/g, /atob\([^)]{0,60}\)/g ]) {
  const ms = [...b.matchAll(pat)].map(m => m[0].slice(0, 120));
  if (ms.length) console.log('PAT', pat.source.slice(0, 30), '->', [...new Set(ms)].slice(0, 8));
}

// any <a> with real domains
const aLinks = [...new Set([...b.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => !/thenaukriadda|wp-|fonts|googletag|w3\.org/.test(u)))];
console.log('external links:', aLinks.slice(0, 15));

// form actions
const forms = [...b.matchAll(/<form[^>]*action="([^"]+)"[^>]*>/g)].map(m => m[1]);
console.log('forms:', [...new Set(forms)].slice(0, 10));
