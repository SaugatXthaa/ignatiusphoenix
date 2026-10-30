// Task 208 — anichan bundle diff: find the servers call-site, param names,
// session shape, crypto constants, X-Wk — compare against the Task 162 contract.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BASE = 'https://anichan.to';

const chunks = [
  '7621-ffc5dd84f4be2b07',
  '4881-0f5403e2e9b7402b',
  '4546-c749d4f5b8625334',
  '8550-c4817902e50d6482',
  '9953-019e37fe950eff8b',
  '2619-3c9e02e22d10480a',
  '1255-5c680abb9db89955',
];
fs.mkdirSync('/tmp/ac_chunks', { recursive: true });
for (const c of chunks) {
  const r = await gotScraping.get(`${BASE}/_next/static/chunks/${c}.js`, {
    headers: { 'User-Agent': UA }, throwHttpErrors: false, http2: false, timeout: { request: 20000 },
  });
  if (r.statusCode !== 200) { console.log(c, 'HTTP', r.statusCode); continue; }
  fs.writeFileSync(`/tmp/ac_chunks/${c}.js`, r.body);
  const body = String(r.body);
  const api = [...body.matchAll(/["'`](\/api\/[a-zA-Z0-9/_?=&.-]+)["'`]/g)].map((m) => m[1]);
  const wk = body.match(/6be19f72/);
  const consts = [...body.matchAll(/["'`]([A-Za-z0-9+/=]{40,50})["'`]/g)]
    .map((m) => m[1]).filter((s) => /^[A-Za-z0-9+/]{43}=$/.test(s));
  console.log(`── ${c}.js  (${body.length}B)`);
  if (api.length) console.log('   api:', [...new Set(api)].join(' | '));
  if (wk) console.log('   XWK const 6be19f72: PRESENT');
  if (consts.length) console.log('   b64 consts:', [...new Set(consts)].slice(0, 6).join(' | '));
  for (const kw of ['watch/session', 'watch/servers', 'watch/episodes', 'tier', 'category', 'turnstile', 'entitle', 'X-Wk', 'x-wk']) {
    const idx = body.indexOf(kw);
    if (idx >= 0) console.log(`   hit "${kw}" @${idx}`);
  }
}
