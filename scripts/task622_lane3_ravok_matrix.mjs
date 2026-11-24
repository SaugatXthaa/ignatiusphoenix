// Task 622 — LANE 3i matrix on the PROD-SIGNED master URL (captured live from
// the production lane minutes ago) + fresh-mint attempts with referer variants.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');

const DESKTOP155 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const DESKTOP131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANIMESALT = 'https://animesalt.cx/';
const SIGNED = 'https://ravok.buzz/cdn/hls/a693585b9a146f10110cc02796e18144/master.m3u8?md5=0dhZIdl-Tm2ph4V0caQgyg&expires=1795569511';
const HASH = 'a693585b9a146f10110cc02796e18144';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('signed expires epoch:', 1795569511, '→', new Date(1795569511 * 1000).toISOString(), '| now:', new Date().toISOString());

async function req(url, { method = 'GET', body, headers = {}, timeoutMs = 13000 } = {}) {
  const parsed = assertPublicProbeEntry(url);
  try {
    const res = await gs(parsed.href, {
      method, body, headers, timeout: { request: timeoutMs }, throwHttpErrors: false,
      followRedirect: true, https: { rejectUnauthorized: false },
    });
    const setc = res.headers['set-cookie'];
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : String(res.body || ''), cookies: Array.isArray(setc) ? setc : (setc ? [setc] : []) };
  } catch (e) { return { status: 0, error: String(e?.code || e?.message || e).slice(0, 110), body: '', cookies: [] }; }
}

console.log('\n══ A. signed master.m3u8 header matrix (SAME prod URL) ══');
const VARIANTS = [
  ['bare (no headers)', {}],
  ['UA-desktop-155 only', { 'User-Agent': DESKTOP155 }],
  ['UA-desktop-131 only (code UA)', { 'User-Agent': DESKTOP131 }],
  ['UA-desktop + Referer animesalt.cx', { 'User-Agent': DESKTOP155, 'Referer': ANIMESALT }],
  ['UA-desktop + Referer ravok.buzz', { 'User-Agent': DESKTOP155, 'Referer': 'https://ravok.buzz/' }],
  ['UA-mobile only', { 'User-Agent': MOBILE }],
  ['UA-mobile + Referer animesalt.cx', { 'User-Agent': MOBILE, 'Referer': ANIMESALT }],
  ['no-UA (ffmpeg) bare', {}],
  ['no-UA + Referer animesalt.cx', { 'Referer': ANIMESALT }],
];
for (const [label, headers] of VARIANTS) {
  const r = await req(SIGNED, { headers });
  const head = r.body.slice(0, 50).replace(/\n/g, '\\n');
  console.log(`  ${label.padEnd(38)} → ${r.status} (${r.body.length}b) ${r.status === 200 ? 'head=' + head : (r.body.match(/Error[^<]*/)?.[0] || '')}${r.error ? ' ERR:' + r.error : ''}`);
  await sleep(1100);
}

console.log('\n══ B. embed + getVideo with referer variants (fresh mint attempts) ══');
for (const [tag, referer] of [['animesalt.cx', ANIMESALT], ['no-referer', ''], ['google', 'https://www.google.com/'], ['ravok', 'https://ravok.buzz/']]) {
  const e = await req(`https://ravok.buzz/video/${HASH}`, { headers: { 'User-Agent': DESKTOP131, ...(referer ? { Referer: referer } : {}) } });
  const txt = e.body.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  let jar = [];
  for (const c of e.cookies) { const m = /^([^=]+)=([^;]*)/.exec(c); if (m) jar.push(`${m[1]}=${m[2]}`); }
  console.log(`  [${tag}] embed → ${e.status} "${txt.slice(0, 40)}" cookie=${jar.length ? jar[0].slice(0, 30) : '—'}`);
  if (e.status === 200 && jar.length && !/not found/i.test(txt)) {
    const v = await req(`https://ravok.buzz/player/index.php?data=${encodeURIComponent(HASH)}&do=getVideo`, {
      method: 'POST',
      headers: { 'User-Agent': DESKTOP131, ...(referer ? { Referer: referer } : {}), 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', Cookie: jar.join('; ') },
      body: `hash=${encodeURIComponent(HASH)}&r=${encodeURIComponent(referer || 'https://ravok.buzz/')}`,
    });
    const isJson = v.body.trim().startsWith('{');
    console.log(`    getVideo → ${v.status} json=${isJson} (${v.body.length}b) ${isJson ? 'videoSource=' + ((JSON.parse(v.body).videoSource || 'NO').toString().slice(0, 60)) : txt.slice(0, 30)}`);
    if (isJson) {
      const vs = JSON.parse(v.body).videoSource;
      if (vs) {
        const m1 = await req(vs, { headers: { 'User-Agent': DESKTOP } });
        console.log(`    master (UA only) → ${m1.status} (${m1.body.length}b)`);
        const m2 = await req(vs, { headers: {} });
        console.log(`    master (bare)   → ${m2.status} (${m2.body.length}b)`);
        const m3 = await req(vs, { headers: { 'User-Agent': DESKTOP, Referer: ANIMESALT } });
        console.log(`    master (UA+Ref) → ${m3.status} (${m3.body.length}b)`);
      }
    }
  }
  await sleep(1300);
}
console.log('\nLANE3I MATRIX DONE');
