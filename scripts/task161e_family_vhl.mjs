#!/usr/bin/env node
// Task 161e — MLB content-page on OTHER family members (maybe some mirror
// origins don't challenge) + verhdlink page-markup inspection.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PATH_MLB = '/movie/mKs_lu43nqhwobdtyf53t2udow6yd4';

const { gotScraping: gs } = await import('got-scraping');

async function tryGs(url, extra = {}) {
  try {
    const r = await gs.get(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html', ...extra },
      timeout: { request: 15000 }, throwHttpErrors: false, http2: false,
    });
    return { status: r.statusCode, body: String(r.body || '') };
  } catch (e) { return { status: null, body: '', error: String(e?.message || e).slice(0, 70) }; }
}

console.log('== movielinkbd content page across family members ==');
for (const base of [
  'https://7wjhad.movielinkbd.pw',
  'https://w23gdv.movielinkbd.pw',
  'https://vpha33.movielinkbd.pw',
  'https://ssged4.movielinkbd.li',
  'https://movielinkbd.one',
]) {
  const r = await tryGs(base + PATH_MLB);
  const chal = /Just a moment|cf-challenge|challenge-platform/.test(r.body);
  const hasData = r.body.includes('mlbdInlinePlayerData');
  console.log(`  ${base.padEnd(38)} HTTP ${r.status} bytes=${r.body.length} challenge=${chal} playerData=${hasData}${r.error ? ' ' + r.error : ''}`);
}

console.log('\n== verhdlink page markup inspection ==');
const v = await tryGs('https://verhdlink.cam/movie/tt1375666');
console.log(`  page HTTP ${v.status} bytes=${v.body.length}`);
const checks = {
  '_player-mirrors': (v.body.match(/_player-mirrors/g) || []).length,
  'data-link': (v.body.match(/data-link/g) || []).length,
  'latino': (v.body.match(/latino/g) || []).length,
  'castellano': (v.body.match(/castellano/g) || []).length,
  'Inception text': /Inception/i.test(v.body),
  'serversicuro': (v.body.match(/serversicuro/g) || []).length,
  'vidmoly': (v.body.match(/vidmoly/g) || []).length,
  'iframe': (v.body.match(/<iframe/g) || []).length,
  'vue/react root': /id="app"|__vue__|data-v-app|__NEXT_DATA__/.test(v.body),
  'not-found hint': /not found|no encontrado|404/i.test(v.body),
};
for (const [k, val] of Object.entries(checks)) console.log(`    ${k}: ${val}`);
const scripts = [...v.body.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
console.log('  external scripts:', [...new Set(scripts)].slice(0, 8));
// any XHR/fetch API endpoints referenced inline
const apiHints = [...v.body.matchAll(/(?:fetch\(|axios|url:\s*['"])([^'"\s)]+)/g)].map(m => m[1]).filter(u => /^\//.test(u));
console.log('  inline api hints:', [...new Set(apiHints)].slice(0, 8));
