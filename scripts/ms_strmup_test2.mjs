import { got } from 'got-scraping';
import fs from 'fs';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const jar = new Map();
const setc = (h) => { for (const c of h || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim()); } };
const ck = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
const r1 = await got('https://strmup.to/embed/yeaWvjLTGDOQC', { headers: { 'user-agent': UA, referer: 'https://multishows.top/' }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
setc(r1.headers['set-cookie']);
const loc = (r1.body.match(/window\.location\.replace\('([^']+)'\)/) || [])[1];
const r2 = await got(loc, { headers: { 'user-agent': UA, referer: 'https://strmup.to/embed/yeaWvjLTGDOQC', cookie: ck() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, followRedirect: false, timeout: { request: 30000 } });
setc(r2.headers['set-cookie']);
const tknLoc = r2.headers.location;
console.log('tkn redirect:', tknLoc);
// follow with the SAME host but https
const url = tknLoc.replace('http://', 'https://');
const r3 = await got(url, { headers: { 'user-agent': UA, referer: loc, cookie: ck() }, throwHttpErrors: false, https: { rejectUnauthorized: false }, timeout: { request: 30000 } });
setc(r3.headers['set-cookie']);
console.log('ww-node page:', r3.statusCode, 'len:', r3.body.length, 'm3u8:', r3.body.includes('.m3u8'), 'sources:', r3.body.includes('sources'));
fs.writeFileSync('/tmp/ms_strmup8.html', r3.body);
if (r3.body.includes('.m3u8') || r3.body.includes('sources')) {
  for (const pat of ['m3u8', 'sources', 'subtitle', 'file', 'token']) {
    const ms = [...r3.body.matchAll(new RegExp('.{60}' + pat + '.{130}', 'gi'))].map(m => m[0].replace(/\s+/g, ' '));
    console.log(`=== ${pat} (${ms.length}) ===`);
    [...new Set(ms)].slice(0, 3).forEach(x => console.log('  ', x.slice(0, 190)));
  }
}
