#!/usr/bin/env node
// Task 570 — captcha api.php contract probe (action=get etc.) + check the
// full verify() flow in the gate page tail.
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const get = async (url, hdrs = {}) => {
  const r = await gotScraping({
    url, headers: { 'User-Agent': UA, ...hdrs },
    headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    throwHttpErrors: false, timeout: { request: 20000 }, followRedirect: true, http2: true,
  });
  return r;
};

for (const q of ['action=get', 'action=get&type=random', 'action=init', 'action=challenge']) {
  const r = await get('https://nextgencloudfabric.com/embed/captcha/api.php?' + q, {
    Referer: 'https://nextgencloudfabric.com/', Accept: 'application/json',
  });
  console.log(`api.php?${q} ->`, r.statusCode, String(r.body || '').replace(/\s+/g, ' ').slice(0, 300));
}

// gate page tail — the verify() + widget loader
const page = await get('https://imdb.su/embed/movie/tt1375666', { Referer: 'https://imdb.su/' });
const src = String(page.body || ''); // not needed; fetch gate page again fresh below

// captcha JS asset (loader)
const js = await get('https://nextgencloudfabric.com/embed/captcha/assets/cst-captcha.js?v=1794360899', {
  Referer: 'https://nextgencloudfabric.com/', Accept: '*/*',
});
const jb = String(js.body || '');
console.log('\ncst-captcha.js:', js.statusCode, jb.length, 'B');
// find api usage + answer computation
const calls = [...new Set([...jb.matchAll(/['"](action=[a-z_]+|\/embed\/captcha\/[^'"]+|verify\.php[^'"]*)['"]/g)].map((m) => m[1]))];
console.log('api calls in js:', JSON.stringify(calls, null, 1));
const fm = jb.match(/function\s+\w*[sS]olve[\s\S]{0,900}/) || jb.match(/api\.php[\s\S]{0,700}/);
console.log('solver excerpt:', fm ? fm[0].replace(/\s+/g, ' ').slice(0, 900) : '(none)');
