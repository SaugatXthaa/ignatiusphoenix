#!/usr/bin/env node
// Task 259 — E2E: full ladder from modpro archive → playable googleusercontent bytes
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const t0 = Date.now();
const el = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;

async function grab(url, opts = {}) {
  const r = await gotScraping({
    url, method: opts.method || 'GET', form: opts.form,
    headers: { 'user-agent': UA, 'x-token': 'driveseed.org', accept: 'text/html,*/*;q=0.8', ...(opts.headers || {}) },
    timeout: { request: 25000 }, throwHttpErrors: false,
    followRedirect: opts.followRedirect !== false,
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    cookieJar: opts.jar,
  });
  return { status: r.statusCode, body: String(r.body || ''), url: r.url || url, headers: r.headers };
}

// A. modpro archive → sid url
const archive = process.argv[2] || 'https://links.modpro.blog/archives/101939';
const ra = await grab(archive, { headers: { referer: 'https://moviesmod.ai.in/' } });
const sidUrl = [...ra.body.matchAll(/href="(https?:\/\/en\.thenaukriadda\.in\/\?sid=[^"]+)"/g)].map(m => m[1])[0];
if (!sidUrl) { console.log('no sid link'); process.exit(1); }
console.log(el(), 'sid ok');

// B. ladder
const jar = new CookieJar();
let url = sidUrl, form = null, referer = 'https://links.modpro.blog/';
let direct = null;
for (let hop = 0; hop < 6 && !direct; hop++) {
  const r = form
    ? await grab(url, { method: 'POST', form, jar, headers: { referer, 'content-type': 'application/x-www-form-urlencoded', 'x-token': 'en.thenaukriadda.in' } })
    : await grab(url, { jar, headers: { referer } });
  // stage2 contract?
  const ckM = r.body.match(/sc\("([^"]+)"\s*,\s*"([^"]+)"\s*,\s*\d+\)/);
  const hrefM = r.body.match(/setAttribute\('href'\s*,\s*"((?:[^"\\]|\\.)*)"/);
  const goM = hrefM ? [null, hrefM[1]] : (r.body.match(/lp_go=lp-[a-z0-9]+/i) ? [null, '/?' + r.body.match(/lp_go=lp-[a-z0-9]+/i)[0]] : null);
  if (ckM && goM) {
    const ckVal = ckM[2].replace(/\\\//g, '/');
    const goUrl = (goM[1] || goM[0]).replace(/\\\//g, '/');
    const base = new URL(r.url).origin;
    await jar.setCookie(`${ckM[1]}=${ckVal}; Path=/; Domain=${new URL(base).hostname}`, base);
    const r3 = await grab(new URL(goUrl, base).href, { jar, headers: { referer: String(r.url), 'x-token': 'en.thenaukriadda.in' } });
    console.log(el(), 'lp_go fetch:', r3.status, r3.body.length, 'title=', (r3.body.match(/<title>([^<]*)<\/title>/i) || [])[1]);
    const loc = r3.body.match(/window\.location\.replace\("([^"]+)"\)/);
    if (loc) {
      const dsUrl = loc[1].replace(/\\\//g, '/');
      console.log(el(), 'driveseed r-url ok');
      // C. driveseed /r → /file/{id}
      const rf = await grab(dsUrl, { headers: { referer: 'https://en.thenaukriadda.in/' } });
      const fileLoc = rf.body.match(/window\.location\.replace\(["']([^"']+)["']\)/) || [null, String(rf.url)];
      const fileAbs = new URL(fileLoc[1], String(rf.url)).href;
      const fileId = (fileAbs.match(/file\/([A-Za-z0-9]+)/) || [])[1];
      console.log(el(), 'driveseed fileId:', fileId);
      // D. instant generation
      await grab(`https://driveseed.org/mfile/${fileId}`, {
        method: 'POST', form: { action: 'instant', key: fileId, action_token: '' },
        headers: { referer: `https://driveseed.org/file/${fileId}`, 'x-requested-with': 'XMLHttpRequest' },
      });
      const r2 = await grab(`https://driveseed.org/file/${fileId}`);
      const cdn = (r2.body.match(/href="(https?:\/\/cdn\.video-gen\.xyz\/[^"]+)"/i) || [])[1];
      if (!cdn) { console.log('no cdn anchor'); break; }
      const r3b = await grab(cdn, { headers: { referer: `https://driveseed.org/file/${fileId}` } });
      const up = new URL(String(r3b.url)).searchParams.get('url');
      direct = up || null;
      console.log(el(), 'direct:', direct ? direct.slice(0, 100) : 'none');
      break;
    }
    if (!loc) console.log('  no loc; body head:', r3.body.slice(0, 250).replace(/\s+/g, ' '));
    break; // stage2 present — stop the ladder loop either way
  }
  // ladder form
  const forms = [...r.body.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/gi)];
  let next = null;
  for (const f of forms) {
    const fm = f[0].match(/<form[^>]*>/i)[0];
    const act = (fm.match(/action=["']?([^"'>\s]*)["']?/i) || [])[1];
    const inputs = [...f[1].matchAll(/<input[^>]*name=["']([^"']+)["'][^>]*value=["']([^"']*)["']/gi)].map(m => [m[1], m[2]]);
    if (inputs.some(([n]) => /^_lp_/.test(n))) { next = { action: act, inputs }; break; }
  }
  if (!next) { console.log(el(), `hop${hop}: no _lp form (len ${r.body.length}) — done`); break; }
  console.log(el(), `hop${hop}: form ok (hop_index=${(next.inputs.find(i => i[0] === '_lp_hop_index') || [])[1]})`);
  // honor the countdown only when the page shows one (lp-timer-*); the
  // sid→hop1 POST needs no wait (measured), later hops enforce 10s
  const timerShown = r.body.match(/id="lp-timer-(?:s\d+)"[^>]*>(\d+)</);
  const waitS = timerShown ? Number(timerShown[1]) + 1 : 0;
  if (waitS) console.log(el(), `waiting ${waitS}s (timer ${timerShown[1]})`);
  else console.log(el(), 'no timer on page — no wait');
  await new Promise(res => setTimeout(res, waitS * 1000));
  url = new URL(next.action || r.url, r.url).href;
  referer = String(r.url);
  form = Object.fromEntries(next.inputs);
}

if (direct) {
  const pr = await fetch(direct, { headers: { 'user-agent': UA, range: 'bytes=0-63' }, signal: AbortSignal.timeout(45000) });
  const buf = Buffer.from(await pr.arrayBuffer());
  console.log(`E2E PROBE ${pr.status} ct=${pr.headers.get('content-type')} cr=${pr.headers.get('content-range')} magic=${buf.subarray(0, 8).toString('hex')} ${JSON.stringify(buf.subarray(0, 12).toString('latin1'))}`);
}
process.exit(0);
