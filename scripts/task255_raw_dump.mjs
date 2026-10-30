// Task 255 — raw contents dump with the module's exact signing shape,
// for both the moviesmod code and gofile's own debug test code (2mQuIL).
import fs from 'node:fs';
import vm from 'node:vm';

const OUT = '/home/z/my-project/scripts/task255_out';
const GOFILE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const GOFILE_LANG = 'en-US';

const context = vm.createContext(Object.assign(Object.create(null), { __ua: GOFILE_UA, __lang: GOFILE_LANG }));
vm.runInContext("this.navigator = { userAgent: String(this.__ua || ''), language: String(this.__lang || 'en-US'), languages: [String(this.__lang || 'en-US'), 'en'] }; this.location = { href: 'https://gofile.io/' }; this.window = this; this.globalThis = this;", context, { timeout: 500 });
vm.runInContext(fs.readFileSync(`${OUT}/live_wt.js`, 'utf8'), context, { timeout: 3000 });

const mint = JSON.parse(String(await (await fetch('https://api.gofile.io/accounts', { method: 'POST', body: '{}', headers: { 'User-Agent': GOFILE_UA, 'Content-Type': 'application/json' } })).text()));
const token = mint?.data?.token;
console.log('[mint]', mint.status, 'token:', token ? token.slice(0, 8) + '…' : '(none)');
await new Promise((r) => setTimeout(r, 3000));

context.__wtToken = token;
const wt = await vm.runInContext("Promise.resolve(typeof generateWT === 'function' ? generateWT(__wtToken) : null).then(v => (v == null ? '' : String(v)))", context, { timeout: 3000 });
console.log('[wt]', String(wt).slice(0, 16) + '…');

for (const code of [fs.readFileSync(`${OUT}/e2e_code.txt`, 'utf8').trim(), '2mQuIL']) {
  const r = await fetch(`https://api.gofile.io/contents/${code}?page=1&pageSize=100&sortField=name&sortDirection=1`, {
    headers: { 'User-Agent': GOFILE_UA, Authorization: `Bearer ${token}`, 'X-Website-Token': String(wt), 'X-BL': GOFILE_LANG, Accept: 'application/json' },
  });
  const text = String(await r.text());
  console.log(`\n[contents ${code}] HTTP ${r.status} body:`, text.slice(0, 800));
  await new Promise((r2) => setTimeout(r2, 6000));
}
