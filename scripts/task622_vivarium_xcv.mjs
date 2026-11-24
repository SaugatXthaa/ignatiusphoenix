// Task 622 — capture the CURRENT vivarium x-cv constant from the live app bundle
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { guardedProbeFetch } = require_('../src/utils/guardedProbe.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

async function get(url) {
  const r = await guardedProbeFetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  return { status: r.status, url: r.url, body: await r.text() };
}

const home = await get('https://vivarium.st/');
console.log('home:', home.status, 'len', home.body.length);
const scripts = [...new Set([...home.body.matchAll(/(?:src|href)="([^"]+\.js[^"]*)"/g)].map(m => m[1]))];
console.log('scripts:', scripts.slice(0, 15));

for (const s of scripts.slice(0, 12)) {
  const u = new URL(s, 'https://vivarium.st/').href;
  const r = await get(u);
  // hunt the signing constants: x-cv value + the sign message shape
  const xcv = [...r.body.matchAll(/x-cv[":'\s]{1,6}([0-9a-f]{8,20})/gi)].map(m => m[1]);
  const xsig = /x-sig/.test(r.body);
  const nonce = /x-nonce/.test(r.body);
  const apiN = /\/api\/n/.test(r.body);
  const apiEs = /\/api\/es/.test(r.body);
  const apiC = /\/api\/c/.test(r.body);
  if (xcv.length || xsig || apiEs) {
    console.log(`${s.slice(0, 60)} len=${r.body.length} x-cv candidates: ${[...new Set(xcv)]} x-sig:${xsig} x-nonce:${nonce} /api/n:${apiN} /api/es:${apiEs} /api/c:${apiC}`);
  }
}
