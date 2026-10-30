// Task 250 probe 7 — LIVE chain test: /filter-index.json search → watch page
// F token → play.anikototv.com/get/<F>.<ep>.<sv>.<lang> → AES-GCM unscramble → embed URL.
import { gotScraping } from 'got-scraping';
import crypto from 'crypto';
import fs from 'fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_KEY = 'ftqPWnK1A1VU7JFMLIxyCoFGWKeh5dmvDd34azebmgU';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, referer, accept) {
  const res = await gotScraping.get(url, {
    headers: { 'User-Agent': UA, Accept: accept || '*/*', ...(referer && { Referer: referer }) },
    timeout: { request: 20000 }, throwHttpErrors: false, http2: false,
  });
  return { status: res.statusCode, body: String(res.body || '') };
}

function unscramble(b64url) {
  const b64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const raw = b64(b64url);
  const iv = raw.subarray(0, 12);
  const ct = raw.subarray(12);
  const key = b64(PAGE_KEY); // the page base64-decodes PAGE_KEY itself → 32 bytes
  if (key.length !== 32) throw new Error(`key len ${key.length}`);
  const tag = ct.subarray(ct.length - 16);
  const data = ct.subarray(0, ct.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

// 1. filter-index.json — the search index
console.log('=== 1. /filter-index.json ===');
const idx = await get('https://anikototv.com/filter-index.json', 'https://anikototv.com/', 'application/json');
console.log('status:', idx.status, 'len:', idx.body.length);
let indexRows = [];
try {
  const j = JSON.parse(idx.body);
  console.log('type:', Array.isArray(j) ? `array[${j.length}]` : Object.keys(j).join(','));
  indexRows = Array.isArray(j) ? j : (j.results?.data || j.data || []);
  if (indexRows.length) {
    console.log('row keys:', JSON.stringify(Object.keys(indexRows[0])));
    console.log('sample:', JSON.stringify(indexRows.slice(0, 2)).slice(0, 400));
    const jjk = indexRows.filter((r) => JSON.stringify(r).toLowerCase().includes('jujutsu'));
    console.log('jujutsu rows:', JSON.stringify(jjk.slice(0, 4), null, 1).slice(0, 600));
  }
} catch (e) { console.log('parse fail:', e.message, 'head:', idx.body.slice(0, 200)); }

// 2. watch page → F token
console.log('\n=== 2. watch page F token ===');
const w = await get('https://anikototv.com/watch/holo-graffiti-5946/', 'https://anikototv.com/home/');
const F = (w.body.match(/F="([A-Za-z0-9_-]{20,})"/) || [])[1];
console.log('watch status:', w.status, 'F:', F);

// 3. /get/<F>.<ep>.<sv>.<lang>
console.log('\n=== 3. play /get/ chain ===');
for (const [ep, sv, lang] of [[1, 2, 'sub'], [1, 1, 'sub'], [1, 2, 'dub']]) {
  const hash = `${F}.${ep}.${sv}.${lang}`;
  const r = await get(`https://play.anikototv.com/get/${encodeURIComponent(hash)}`, 'https://play.anikototv.com/watch', 'application/json');
  console.log(`[${lang} sv${sv} ep${ep}] /get/ status:`, r.status, 'len:', r.body.length, 'head:', r.body.slice(0, 160));
  if (r.status === 200) {
    try {
      const j = JSON.parse(r.body);
      console.log('  mode:', j.mode, 'info len:', (j.info || '').length, 'info head:', (j.info || '').slice(0, 50));
      if (j.mode === 'embed' && j.info) {
        try {
          const url = unscramble(j.info);
          console.log('  ★ DECRYPTED EMBED URL:', url.slice(0, 160));
        } catch (e) { console.log('  decrypt fail:', e.message); }
      }
    } catch { /* non-json */ }
  }
  await sleep(700);
}
console.log('\nDONE');
