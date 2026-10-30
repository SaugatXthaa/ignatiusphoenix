#!/usr/bin/env node
// Task 259 — naukriadda ladder deep-dive: dump every form + JS on each response
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    // keep the cookie jar across the ladder
    cookieJar: opts.jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url };
}

const sidUrl = process.argv[2];
if (!sidUrl) { console.log('need sid url'); process.exit(1); }

const jar = { serializeSync: () => ({}), deserializeSync: () => null, getCookieStringSync: () => '', setCookieSync: () => {} };
// use got's own ToughCookie jar
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));
const jarObj = CookieJar ? new CookieJar() : null;

const r0 = await grab(sidUrl, { jar: jarObj });
console.log('HOP0:', r0.status, 'len=', r0.body.length, 'title=', (r0.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
const forms0 = [...r0.body.matchAll(/<form[\s\S]*?<\/form>/gi)];
console.log('forms:', forms0.length);
const f0 = forms0[0] ? forms0[0][0] : '';
const action0 = (f0.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1] || '';
const inputs0 = [...f0.matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
console.log('form0 action:', action0, 'inputs:', inputs0.map(i => i[0]).join(','), 'values-len:', inputs0.map(i => i[1].length).join(','));

const r1 = await grab(new URL(action0 || 'https://en.thenaukriadda.in/', sidUrl).href, {
  method: 'POST', form: Object.fromEntries(inputs0), jar: jarObj,
  headers: { referer: sidUrl, 'content-type': 'application/x-www-form-urlencoded' },
});
console.log('\nHOP1(POST):', r1.status, 'len=', r1.body.length, 'url=', r1.url.slice(0, 80));
console.log('title:', (r1.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);

// dump ALL forms in r1
const forms1 = [...r1.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)];
console.log('forms in r1:', forms1.length);
forms1.forEach((f, i) => {
  const fm = f[0].match(/<form[^>]*>/i)[0];
  const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1];
  const ins = [...f[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => m[1]);
  console.log(`  form${i}: action=${String(act).slice(0, 80)} inputs=${ins.join(',')}`);
});

// dump inline <script> blocks that mention _lp / location / fetch
const scripts = [...r1.body.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).filter(s => /_lp|location|fetch|redirect/i.test(s));
console.log('\nscripts mentioning _lp/location/fetch:', scripts.length);
scripts.slice(0, 5).forEach((s, i) => {
  console.log(`--- script${i} (${s.length}B):`);
  console.log(s.replace(/\s+/g, ' ').slice(0, 600));
});

// look for _lp_chain / _lp_hop_index anywhere
const chain = r1.body.match(/_lp_chain[^>]{0,120}/);
console.log('\n_lp_chain mention:', chain ? chain[0].slice(0, 140) : 'none');
const hopIdx = r1.body.match(/_lp_hop_index[^>]{0,80}/);
console.log('_lp_hop_index mention:', hopIdx ? hopIdx[0].slice(0, 100) : 'none');

// any base64 blobs / data attributes
const dataAttrs = [...r1.body.matchAll(/data-([a-z-]+)=["']([A-Za-z0-9+/=]{40,})["']/g)].map(m => m[1]);
console.log('long data-* attrs:', dataAttrs.slice(0, 6));

// outbound non-blog links
const out = [...new Set([...r1.body.matchAll(/href="(https?:\/\/[^"]+)"/g)].map(m => m[1]))].filter(u => !/thenaukriadda|templatelens|gmpg|wordpress|wp-|facebook|twitter|google|fonts|gravatar/i.test(u));
console.log('outbound links:', out.length);
out.slice(0, 10).forEach(u => console.log('  ', u.slice(0, 110)));
