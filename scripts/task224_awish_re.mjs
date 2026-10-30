// Task 224 — awish.pro (streamwish family) challenge-chain RE with cookie jar.
import { CookieJar } from 'tough-cookie';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const jar = new CookieJar();
const { gotScraping } = await import('got-scraping');
const IFRAME = { 'Sec-Fetch-Dest': 'iframe', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'cross-site' };

async function step(n, url, extra = {}) {
  const r = await gotScraping({
    url, headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    headers: { 'User-Agent': UA, Referer: 'https://gogoanime.by/', ...IFRAME, ...extra },
    cookieJar: jar, throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: false,
  });
  const loc = r.headers.location || '';
  console.log(`step${n}: ${r.statusCode} loc=${String(loc).slice(0, 90)} len=${(r.body || '').length}`);
  console.log('  set-cookie:', (r.headers['set-cookie'] || []).map((c) => String(c).split(';')[0]).join(' | ') || '(none)');
  return r;
}

const EP = 'https://awish.pro/e/9wpitjtfgr2o';
const r1 = await step(1, EP);
let body = String(r1.body || '');
let challenge = body.match(/window\.location\.replace\('([^']+)'/)?.[1];
console.log('challenge url:', challenge ? challenge.slice(0, 130) : '(none in body)');

if (challenge) {
  const r2 = await step(2, challenge, { 'Sec-Fetch-Site': 'same-origin' });
  const loc2 = r2.headers.location;
  let finalBody = String(r2.body || '');
  let finalUrl = challenge;
  if (loc2) {
    finalUrl = new URL(loc2, challenge).href;
    console.log('step2 redirected to:', finalUrl.slice(0, 100));
    const r3 = await step(3, finalUrl, { 'Sec-Fetch-Site': 'same-origin' });
    finalBody = String(r3.body || '');
  }
  const fs = await import('fs');
  fs.writeFileSync('/tmp/awish_chain.html', finalBody);
  for (const [re, n] of [[/jwplayer/g, 'jwplayer'], [/file:\s*["']([^"']{10,100})/g, 'file'], [/m3u8/g, 'm3u8'], [/sources/g, 'sources'], [/\.mp4/g, 'mp4']]) {
    const ms = [...finalBody.matchAll(re)].slice(0, 3).map((m) => m[1] || n);
    console.log(`  page ${n}: ${ms.length ? JSON.stringify(ms) : 'none'}`);
  }
  console.log('cookies:', (await jar.getCookies('https://awish.pro')).map((c) => c.key).join(','));
}
