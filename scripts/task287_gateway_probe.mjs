// Task 287 — sandbox-side Atlantic gateway behavior probe:
// 1) helios resolve → decrypt → master URL
// 2) fetch master twice (single-use payload hypothesis)
// 3) got-scraping fingerprint comparison
// 4) child playlist + segment inspection (placeholder/splash traits)
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const atl = require('/home/z/my-project/phoenix-analysis/src/nuvio/atlantic.cjs');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HEADERS = {
  'User-Agent': UA,
  'Origin': 'https://atlantic.st',
  'Referer': 'https://atlantic.st/',
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Sec-Fetch-Dest': 'empty',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'cross-site',
};

const TMDB = process.argv[2] || '27205';
const TYPE = process.argv[3] || 'movie';

// 1) helios resolve (plain fetch, same as scraper)
const q = new URLSearchParams({ tmdbId: TMDB, type: TYPE });
if (TYPE === 'tv') { q.set('seasonId', '1'); q.set('episodeId', '1'); }
const hr = await fetch(`https://stream.hls.lol/helios?${q}`, { headers: HEADERS });
const hj = await hr.json().catch(() => null);
console.log('helios status:', hr.status, 'sources:', hj?.sources ? Object.keys(hj.sources).join(',') : 'none');

if (!hj?.sources) process.exit(1);

// decrypt payload candidates using the scraper's own decryptor
const candidates = [];
for (const name of ['Moscow', 'Novo', 'Omsk']) {
  const raw = hj.sources?.[name]?.url;
  if (typeof raw !== 'string' || !raw) continue;
  try {
    // reuse internal decryptor indirectly: atlantic exports only getStreams/gateReset/takeValidatedBody
    // so replicate: hl_ = AES-GCM with v2 key
    const { heliosPayloadDecrypt } = await decryptHack();
    const u = heliosPayloadDecrypt(raw);
    if (/^https?:\/\//.test(u)) candidates.push({ name, url: u });
  } catch (e) { console.log(`${name} decrypt fail: ${e.message}`); }
}
console.log('candidates:', candidates.map(c => `${c.name} ${c.url.slice(0, 80)}`).join('\n  '));
if (!candidates.length) process.exit(1);

async function decryptHack() {
  // replicate heliosPayloadDecrypt (key + prefix logic from atlantic.cjs)
  const crypto = await import('crypto');
  const HELIOS_KEY_V2_HEX = '117c358bcfcaf8fe2cfca57c9d2238a300e1c4de2efb83a5012ba84d8a31f1dd';
  const NESTEROV_KEY_HEX = 'e4b8a1d6f2c9037b5a8e4d1c6f9b2085a7c3e9f6d1b4a8c2e5f7a0d3b6c9e2f5';
  function heliosPayloadDecrypt(url) {
    const prefix = url.startsWith('hl_') ? 'hl_' : url.startsWith('ns_') ? 'ns_' : null;
    if (!prefix) return url;
    const keyHex = prefix === 'hl_' ? HELIOS_KEY_V2_HEX : NESTEROV_KEY_HEX;
    const blob = Buffer.from(url.slice(prefix.length), 'hex');
    const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), blob.subarray(0, 12));
    d.setAuthTag(blob.subarray(blob.length - 16));
    return Buffer.concat([d.update(blob.subarray(12, blob.length - 16)), d.final()]).toString('utf8');
  }
  return { heliosPayloadDecrypt };
}

// 2) fetch master TWICE with plain fetch
const masterUrl = candidates[0].url;
console.log('\n=== master:', masterUrl);
for (let i = 1; i <= 2; i++) {
  const t0 = Date.now();
  try {
    const r = await fetch(masterUrl, { headers: HEADERS, redirect: 'follow' });
    const body = await r.text();
    console.log(`fetch#${i}: status=${r.status} ct=${r.headers.get('content-type')} len=${body.length} ms=${Date.now() - t0}`);
    if (i === 1 && r.ok) {
      globalThis.masterBody = body;
      console.log(body.split('\n').slice(0, 10).join('\n'));
    }
  } catch (e) { console.log(`fetch#${i}: ERR ${e.message} ms=${Date.now() - t0}`); }
}

// 3) got-scraping fingerprint on the same URL
try {
  const { gotScraping } = await import('got-scraping');
  const t0 = Date.now();
  const g = await gotScraping.get(masterUrl, { headers: HEADERS, throwHttpErrors: false, http2: false, timeout: { request: 15000 } });
  console.log(`got-scraping: status=${g.statusCode} len=${g.body?.length} ms=${Date.now() - t0}`);
} catch (e) { console.log('got-scraping: ERR', e.message); }

// 4) child + segments from the plain-fetch master body
const masterBody = globalThis.masterBody;
if (masterBody && masterBody.startsWith('#EXTM3U')) {
  const lines = masterBody.split('\n').map(l => l.trim());
  let childUri = '';
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      for (let k = i + 1; k < lines.length; k++) if (lines[k] && !lines[k].startsWith('#')) { childUri = lines[k]; break; }
      break;
    }
  }
  const childUrl = childUri ? new URL(childUri, masterUrl).href : null;
  console.log('\n=== child:', childUrl);
  if (childUrl) {
    const cr = await fetch(childUrl, { headers: HEADERS });
    const cb = await cr.text();
    console.log('child status:', cr.status, 'len:', cb.length);
    const segs = cb.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    const durs = [...cb.matchAll(/#EXTINF:([\d.]+)/g)].map(m => parseFloat(m[1]));
    console.log('segs:', segs.length, 'sum-dur:', durs.reduce((a, b) => a + b, 0).toFixed(1));
    console.log('first segs:', segs.slice(0, 3).join(' | '));
    console.log('ENDLIST:', cb.includes('#EXT-X-ENDLIST'));
    if (segs[0]) {
      const segAbs = new URL(segs[0], childUrl).href;
      const sr = await fetch(segAbs, { headers: { ...HEADERS, Range: 'bytes=0-4095' } });
      const buf = Buffer.from(await sr.arrayBuffer());
      console.log('seg0:', sr.status, 'ct:', sr.headers.get('content-type'), 'bytes:', buf.length);
      console.log('magic:', buf.subarray(0, 12).toString('hex'), '| ts-sync:', buf[0] === 0x47 && buf[188] === 0x47);
      console.log('ascii:', buf.toString('latin1').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').slice(0, 180));
    }
  }
} else {
  console.log('master body not playable:', masterBody?.slice(0, 200));
}
