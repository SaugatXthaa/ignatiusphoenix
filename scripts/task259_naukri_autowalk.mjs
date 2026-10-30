#!/usr/bin/env node
// Task 259 — full naukriadda ladder auto-walk with the _lp_chain contract
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, accept: 'text/html,*/*;q=0.8', 'accept-language': 'en-US,en;q=0.9', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: opts.jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url };
}

const FAM_RE = /(hubcloud\.[a-z]+|hubdrive\.[a-z]+|gdflix\.[a-z]+|driveseed\.[a-z]+|gofile\.io\/|pixeldrain\.com|hubcdn\.[a-z]+|1fichier\.com|vikingfile\.com|karfile\.com|ranoz\.gg|krakenfiles\.com|urlflix\.xyz|workers\.dev|r2\.dev|googleusercontent\.com|video-leech\.pro)/i;
const sidUrl = process.argv[2];
if (!sidUrl) { console.log('need sid url'); process.exit(1); }

const jar = CookieJar ? new CookieJar() : null;
let url = sidUrl;
let referer = 'https://links.modpro.blog/';
let form = null;

for (let hop = 0; hop < 12; hop++) {
  let r;
  if (form) {
    r = await grab(url, { method: 'POST', form, jar, headers: { referer, 'content-type': 'application/x-www-form-urlencoded' } });
  } else {
    r = await grab(url, { jar, headers: { referer } });
  }
  const title = (r.body.match(/<title>([^<]*)<\/title>/i) || [])[1];
  console.log(`HOP${hop} ${form ? 'POST' : 'GET '} ${r.status} len=${r.body.length} url=${String(r.url).slice(0, 90)}`);
  console.log(`   title: ${title}`);

  // family check anywhere in body
  const fam = r.body.match(FAM_RE);
  if (fam) {
    console.log('*** FAMILY:', fam[1]);
    const idx = r.body.search(FAM_RE);
    console.log('   ctx:', r.body.slice(Math.max(0, idx - 250), idx + 300).replace(/\s+/g, ' ').slice(0, 500));
    break;
  }

  // find the ladder form (_lp_* inputs)
  const forms = [...r.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)];
  let next = null;
  for (const f of forms) {
    const fm = f[0].match(/<form[^>]*>/i)[0];
    const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1];
    const inputs = [...f[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
    if (inputs.some(([n]) => /^_lp_/.test(n))) {
      next = { action: act, inputs };
      break;
    }
  }
  if (!next) {
    console.log('   no _lp form — chain ends. _lp_chain in body:', /_lp_chain/.test(r.body));
    // maybe the final page carries the target as an anchor
    const anchors = [...r.body.matchAll(/<a[^>]*href=["']([^"']+)["']/gi)].map(m => m[1])
      .filter(u => /^https?:\/\//.test(u) && !/thenaukriadda|vidverto|gmpg|wp-|gravatar|google|fonts/i.test(u));
    console.log('   outbound anchors:', anchors.slice(0, 8));
    break;
  }
  // decode _lp_chain for insight
  const chainEntry = next.inputs.find(([n]) => n === '_lp_chain');
  if (chainEntry) {
    try { console.log('   chain:', Buffer.from(chainEntry[1], 'base64').toString('utf8').slice(0, 200)); } catch { /* */ }
  }
  const hopIdxEntry = next.inputs.find(([n]) => n === '_lp_hop_index');
  if (hopIdxEntry) console.log('   hop_index:', hopIdxEntry[1]);
  const tokEntry = next.inputs.find(([n]) => n === '_lp_token');
  if (tokEntry) console.log('   token len:', tokEntry[1].length);

  url = new URL(next.action || r.url, r.url).href;
  referer = String(r.url);
  form = Object.fromEntries(next.inputs);
}

console.log('\nDONE');
process.exit(0);
