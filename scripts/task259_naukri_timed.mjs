#!/usr/bin/env node
// Task 259 — ladder walk WITH the 10s-per-hop countdown honored
import { gotScraping } from 'got-scraping';
import zlib from 'zlib';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const { CookieJar } = await import('tough-cookie').catch(() => ({ CookieJar: null }));
const DELAY_MS = Number(process.argv[3] || 11000);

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

const FAM_RE = /(hubcloud\.[a-z]+|hubdrive\.[a-z]+|gdflix\.[a-z]+|driveseed\.[a-z]+|gofile\.io\/|pixeldrain\.com|hubcdn\.[a-z]+|1fichier\.com|vikingfile\.com|karfile\.com|ranoz\.gg|krakenfiles\.com|urlflix\.xyz|workers\.dev|r2\.dev|googleusercontent\.com|video-leech\.pro)/i;

function decodeHttp2(v) {
  try {
    const buf = Buffer.from(v, 'base64');
    return zlib.inflateSync(buf).toString('utf8');
  } catch (e) { return 'INFLATE_FAIL: ' + e.message.slice(0, 60); }
}

const sidUrl = process.argv[2];
const jar = CookieJar ? new CookieJar() : null;
let url = sidUrl, form = null, referer = 'https://links.modpro.blog/';
const t0 = Date.now();

for (let hop = 0; hop < 15; hop++) {
  const r = form
    ? await grab(url, { method: 'POST', form, jar, headers: { referer, 'content-type': 'application/x-www-form-urlencoded' } })
    : await grab(url, { jar, headers: { referer } });
  const title = (r.body.match(/<title>([^<]*)<\/title>/i) || [])[1];
  console.log(`HOP${hop} ${form ? 'POST' : 'GET '} ${r.status} len=${r.body.length} title="${title}" (+${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  const fam = r.body.match(FAM_RE);
  if (fam) {
    console.log('*** FAMILY:', fam[1]);
    const idx = r.body.search(FAM_RE);
    console.log('   ctx:', r.body.slice(Math.max(0, idx - 300), idx + 350).replace(/\s+/g, ' ').slice(0, 600));
    break;
  }

  // stage blocks: lp-timer-sN with countdown value, and the form
  const timerMatch = r.body.match(/id="lp-timer-(s\d+)"[^>]*>(\d+)</);
  if (timerMatch) console.log(`   timer ${timerMatch[1]}: ${timerMatch[2]}s`);
  const forms = [...r.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)];
  let next = null;
  for (const f of forms) {
    const fm = f[0].match(/<form[^>]*>/i)[0];
    const fid = (fm.match(/id=["']([^"']+)["']/i) || [])[1];
    const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1];
    const inputs = [...f[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
    if (inputs.some(([n]) => /^_lp_/.test(n))) {
      next = { fid, action: act, inputs };
      break;
    }
  }
  if (!next) { console.log('   no _lp form — chain ends'); break; }
  console.log(`   form #${next.fid} action=${String(next.action).slice(0, 80)}`);
  const h2 = next.inputs.find(([n]) => n === '_lp_http2');
  if (h2) {
    const dec = decodeHttp2(h2[1]);
    console.log('   _lp_http2 decoded:', dec.slice(0, 220));
  }
  const chain = next.inputs.find(([n]) => n === '_lp_chain');
  if (chain) { try { console.log('   chain:', Buffer.from(chain[1], 'base64').toString('utf8').slice(0, 160)); } catch { /* */ } }
  const hidx = next.inputs.find(([n]) => n === '_lp_hop_index');
  if (hidx) console.log('   hop_index:', hidx[1]);

  // HONOR the countdown before the next POST
  const waitS = timerMatch ? Number(timerMatch[2]) + 1 : 11;
  console.log(`   waiting ${waitS}s (countdown contract)...`);
  await new Promise(res => setTimeout(res, waitS * 1000));

  url = new URL(next.action || r.url, r.url).href;
  referer = String(r.url);
  form = Object.fromEntries(next.inputs);
}
console.log('DONE');
process.exit(0);
