#!/usr/bin/env node
// Task 259 — naukriadda ladder walk (fresh sid from live modpro page)
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HDRS = {
  'user-agent': UA,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
  'sec-fetch-site': 'cross-site',
};

async function grab(url, opts = {}) {
  try {
    const r = await gotScraping({
      url,
      method: opts.method || 'GET',
      form: opts.form,
      headers: { ...HDRS, ...(opts.headers || {}) },
      timeout: { request: opts.timeoutMs || 25000 },
      throwHttpErrors: false,
      followRedirect: opts.followRedirect !== false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    return { status: r.statusCode, body: String(r.body || ''), url: r.url || url };
  } catch (e) {
    return { status: 0, body: '', url, error: String(e.message || e).slice(0, 100) };
  }
}

const sidUrl = process.argv[2];
if (!sidUrl) { console.log('usage: node task259_naukri_walk.mjs <naukriadda ?sid= url>'); process.exit(1); }
console.log('SID URL:', sidUrl.slice(0, 120));

let url = sidUrl;
let referer = 'https://links.modpro.blog/';
let jar = {}; // naive cookie jar

for (let hop = 0; hop < 8; hop++) {
  const r = await grab(url, { headers: { referer, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
  console.log(`\nHOP${hop} GET ${r.status} ${String(r.url).slice(0, 100)} len=${r.body.length}`);
  if (r.error) { console.log('  error:', r.error); break; }
  // set-cookie capture
  // (got-scraping keeps its own jar per call; naive: read from headers via custom? skip - rely on form walk)
  const title = (r.body.match(/<title>([^<]*)<\/title>/i) || [])[1];
  console.log('  title:', title);
  if (hop === 0) {
    // decode sid param for insight
    try {
      const sid = new URL(r.url).searchParams.get('sid') || new URL(url).searchParams.get('sid');
      if (sid) {
        const dec = Buffer.from(sid, 'base64').toString('utf8');
        console.log('  sid decoded:', JSON.stringify(dec.slice(0, 200)));
      }
    } catch { /* not b64 */ }
  }
  // family markers
  const fam = r.body.match(/(hubcloud\.|hubdrive\.|gdflix\.|driveseed\.|gofile\.io|pixeldrain\.|hubcdn\.|gdrive\.|1fichier|vikingfile|karfile|ranoz\.|krakenfiles|urlflix\.|workers\.dev|r2\.dev|googleusercontent|\.mp4|\.mkv)/i);
  console.log('  family:', fam ? fam[1] : 'none');
  // js redirects
  const locs = [...r.body.matchAll(/(?:window\.location(?:\.replace\(|\.(?:href|assign)\s*=\s*)|location\.href\s*=\s*|window\.open\s*\()\s*["'`]([^"'`]+)["'`]/g)].map(m => m[1]);
  if (locs.length) console.log('  js-redirects:', locs.slice(0, 4));
  // meta refresh
  const meta = r.body.match(/<meta[^>]*http-equiv=["']?refresh["']?[^>]*content=["']?[^"']*url=([^"'>]+)/i);
  if (meta) console.log('  meta-refresh:', meta[1].slice(0, 100));
  // forms
  const forms = [...r.body.matchAll(/<form[^>]*action=["']?([^"'>\s]*)["']?[^>]*>([\s\S]*?)<\/form>/gi)];
  let walked = false;
  for (const f of forms) {
    const inputs = [...f[2].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["'][^>]*>/gi)]
      .map(x => [x[1], x[2]])
      .filter(([n]) => !/^(s|search|submit)$/i.test(n));
    if (inputs.length && (inputs.some(([n]) => /_lp|token|sid|id/i.test(n)))) {
      const action = f[1] || String(r.url);
      const abs = new URL(action, r.url).href;
      console.log(`  → form POST ${abs.slice(0, 100)} inputs: ${inputs.map(i => i[0]).join(',')}`);
      // JS-submit forms usually need POST
      const pr = await grab(abs, { method: 'POST', form: Object.fromEntries(inputs), headers: { referer: String(r.url), 'content-type': 'application/x-www-form-urlencoded' } });
      console.log(`  form result: ${pr.status} ${String(pr.url).slice(0, 100)} len=${pr.body.length}`);
      const pfam = pr.body.match(/(hubcloud\.|hubdrive\.|gdflix\.|driveseed\.|gofile\.io|pixeldrain\.|hubcdn\.|gdrive\.|1fichier|vikingfile|karfile|ranoz\.|krakenfiles|urlflix\.|workers\.dev|r2\.dev|googleusercontent|\.mp4|\.mkv)/i);
      console.log('  form family:', pfam ? pfam[1] : 'none');
      const ptitle = (pr.body.match(/<title>([^<]*)<\/title>/i) || [])[1];
      console.log('  form title:', ptitle);
      if (pfam) {
        console.log('\n*** FAMILY REACHED via form:', pfam[1]);
        const ctx = pr.body.indexOf(pfam[1]);
        console.log('  ctx:', pr.body.slice(Math.max(0, ctx - 200), ctx + 250).replace(/\s+/g, ' ').slice(0, 400));
        process.exit(0);
      }
      // continue walking from the form result
      url = String(pr.url);
      referer = String(r.url);
      walked = true;
      break;
    }
  }
  if (walked) continue;
  // anchor follow: look for "download"/"continue"/"proceed" anchors or any non-site outbound
  const anchors = [...r.body.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(a => ({ href: a[1], text: a[2].replace(/<[^>]+>/g, '').trim().slice(0, 40) }))
    .filter(a => /^(https?:)?\/\//.test(a.href) && !/thenaukriadda\.in\/(?:$|\?|wp-|#)/.test(a.href) && !/templatelens|gmpg|wordpress|facebook|twitter/i.test(a.href));
  console.log('  anchors:', anchors.length);
  anchors.slice(0, 10).forEach(a => console.log(`     [${a.text}] ${a.href.slice(0, 100)}`));
  if (anchors.length) {
    url = new URL(anchors[0].href, r.url).href;
    referer = String(r.url);
    continue;
  }
  console.log('  chain ends (no form, no anchor)');
  break;
}
process.exit(0);
