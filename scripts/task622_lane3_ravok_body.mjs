// Task 622 — LANE 3i b: identify the 403 body (CF block vs app gate) + a full
// browser-shaped header set + cookie attach on the prod-signed master URL.
import { createRequire } from 'module';
const require_ = createRequire(import.meta.url);
const { assertPublicProbeEntry } = require_('../src/utils/guardedProbe.cjs');
import dns from 'node:dns/promises';

const DESKTOP155 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANIMESALT = 'https://animesalt.cx/';
const SIGNED = 'https://ravok.buzz/cdn/hls/a693585b9a146f10110cc02796e18144/master.m3u8?md5=0dhZIdl-Tm2ph4V0caQgyg&expires=1795569511';
const gs = (await import('got-scraping')).gotScraping;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

try { const a = await dns.lookup('ravok.buzz', { all: true }); console.log('DNS ravok.buzz:', a.map(x => x.address).join(', ')); } catch (e) { console.log('DNS FAIL', e.code); }

async function req(url, { headers = {}, timeoutMs = 13000 } = {}) {
  const parsed = assertPublicProbeEntry(url);
  try {
    const res = await gs(parsed.href, {
      headers, timeout: { request: timeoutMs }, throwHttpErrors: false,
      followRedirect: true, https: { rejectUnauthorized: false },
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'], operatingSystems: ['windows'] },
    });
    const setc = res.headers['set-cookie'];
    return { status: res.statusCode, body: typeof res.body === 'string' ? res.body : String(res.body || ''), hdrs: res.headers, cookies: Array.isArray(setc) ? setc : (setc ? [setc] : []) };
  } catch (e) { return { status: 0, error: String(e?.code || e?.message || e).slice(0, 110), body: '', hdrs: {}, cookies: [] }; }
}

console.log('\n══ 403 body identification ══');
const r = await req(SIGNED, { headers: { 'User-Agent': DESKTOP155 } });
console.log(`status=${r.status} (${r.body.length}b) server=${r.hdrs.server || '?'} cf-ray=${(r.hdrs['cf-ray'] || '?').slice(0, 12)} ct=${r.hdrs['content-type'] || '?'}`);
const text = r.body.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
console.log(`403 TEXT: ${text.slice(0, 300)}`);

console.log('\n══ full browser-shaped header set ══');
const full = {
  'User-Agent': DESKTOP155,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': ANIMESALT,
  'Origin': 'https://animesalt.cx',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
  'Sec-Ch-Ua': '"Chromium";v="155", "Not:A-Brand";v="24"',
  'Sec-Ch-Ua-Mobile': '?0',
  'Sec-Ch-Ua-Platform': '"Windows"',
};
const r2 = await req(SIGNED, { headers: full });
console.log(`full-browser-headers → ${r2.status} (${r2.body.length}b) ${r2.status === 200 ? 'HLS!' : ''}`);

console.log('\n══ mobile full set ══');
const mfull = {
  'User-Agent': MOBILE,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': ANIMESALT,
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
};
const r3 = await req(SIGNED, { headers: mfull });
console.log(`mobile-full → ${r3.status} (${r3.body.length}b)`);
if (r3.status === 200) console.log('  head:', r3.body.slice(0, 120).replace(/\n/g, ' | '));

console.log('\n══ repeat desktop UA ×3 (flap measurement on one URL) ══');
for (let i = 0; i < 3; i++) {
  const rr = await req(SIGNED, { headers: { 'User-Agent': DESKTOP155 } });
  console.log(`  hit ${i + 1}: ${rr.status} (${rr.body.length}b)`);
  await sleep(1000);
}
console.log('\nLANE3I BODY-ID DONE');
