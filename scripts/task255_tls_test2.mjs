import { gotScraping } from 'got-scraping';
import fs from 'node:fs';
import vm from 'node:vm';

const OUT = '/home/z/my-project/scripts/task255_out';
const UA_FULL = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HOST = 'https://api-ap-hkg-1.gofile.io';
const CODE = (fs.existsSync(`${OUT}/e2e_code.txt`) && fs.readFileSync(`${OUT}/e2e_code.txt`, 'utf8').trim()) || '2mQuIL';
const token = fs.readFileSync(`${OUT}/e2e_guest_token.txt`, 'utf8').trim();

function makeSigner(ua) {
  const context = vm.createContext(Object.assign(Object.create(null), { __ua: ua }));
  vm.runInContext('this.navigator = { userAgent: String(this.__ua || \'\') }; this.location = { href: \'https://gofile.io/\' }; this.window = this; this.globalThis = this;', context, { timeout: 500 });
  vm.runInContext(fs.readFileSync(`${OUT}/live_wt.js`, 'utf8'), context, { timeout: 3000 });
  return async (t) => {
    context.__wtToken = String(t);
    return await vm.runInContext("Promise.resolve(typeof generateWT === 'function' ? generateWT(__wtToken) : null).then((v) => (v == null ? '' : String(v)))", context, { timeout: 3000 });
  };
}

const signer = makeSigner(UA_FULL);
const wt = await signer(token);
console.log('[token]', token.slice(0, 8) + '…', '[wt]', wt.slice(0, 12) + '…');
const r = await gotScraping({
  url: `${HOST}/contents/${CODE}?page=1&pageSize=100&sortField=name&sortDirection=1`,
  headers: {
    'Accept': 'application/json',
    'Authorization': `Bearer ${token}`,
    'X-Website-Token': wt,
    'X-BL': 'en-US',
    'Origin': 'https://gofile.io',
    'Referer': 'https://gofile.io/',
  },
  timeout: { request: 20000 },
  throwHttpErrors: false,
});
const body = String(r.body || '');
console.log('[contents got-scraping] status', r.statusCode);
console.log('[contents got-scraping] body', body.slice(0, 1200));
fs.writeFileSync(`${OUT}/e2e_gotscraping_contents.json`, body);
