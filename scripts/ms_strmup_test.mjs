import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const jar = new Map();
const setc = (h) => { for (const c of h || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); } };
const ck = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
// step 1: hit embed, get JS redirect
const r1 = await got('https://strmup.to/embed/yeaWvjLTGDOQC', { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
setc(r1.headers['set-cookie']);
const loc = (r1.body.match(/window\.location\.replace\('([^']+)'\)/) || [])[1];
console.log('step1:', r1.statusCode, 'js-redirect:', loc ? 'YES' : 'NO');
if (!loc) { console.log(r1.body.slice(0, 300)); process.exit(1); }
// step 2: follow the js-redirect immediately with cookies
const r2 = await got(loc, { headers: { 'user-agent': UA, referer: 'https://strmup.to/embed/yeaWvjLTGDOQC', cookie: ck() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, followRedirect: false, timeout: { request: 30000 } });
setc(r2.headers['set-cookie']);
console.log('step2:', r2.statusCode, 'loc:', r2.headers.location || '-', 'len:', r2.body.length);
if (r2.statusCode === 302) {
  // retry original WITHOUT following to ww19 — go again to the embed with cookies
  const r3 = await got('https://strmup.to/embed/yeaWvjLTGDOQC', { headers: { 'user-agent': UA, referer: 'https://multishows.top/', cookie: ck() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
  setc(r3.headers['set-cookie']);
  console.log('step3 (re-hit embed with sid):', r3.statusCode, 'len:', r3.body.length, r3.body.includes('Loading') ? 'STILL-CHALLENGE' : 'PAGE');
  fs.writeFileSync('/tmp/ms_strmup6.html', r3.body);
  if (!r3.body.includes('Loading')) {
    const loc2 = (r3.body.match(/window\.location\.replace\('([^']+)'\)/) || [])[1];
    console.log('new js-redirect:', loc2 ? 'YES' : 'NO');
    if (loc2) {
      const r4 = await got(loc2, { headers: { 'user-agent': UA, referer: 'https://strmup.to/embed/yeaWvjLTGDOQC', cookie: ck() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
      setc(r4.headers['set-cookie']);
      console.log('step4:', r4.statusCode, 'len:', r4.body.length);
      fs.writeFileSync('/tmp/ms_strmup7.html', r4.body);
      console.log('has m3u8:', r4.body.includes('.m3u8'), 'has sources:', r4.body.includes('sources'));
    }
  }
} else {
  fs.writeFileSync('/tmp/ms_strmup7.html', r2.body);
  console.log('has m3u8:', r2.body.includes('.m3u8'), 'has sources:', r2.body.includes('sources'), 'has subtitle:', /subtitle|caption/i.test(r2.body));
}
