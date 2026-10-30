// Task 256r2: measure the veev delivery path — direct (2 TLS classes),
// through the LOCAL proxy, and through the PROD proxy (what the player hit).
import { gotScraping } from 'got-scraping';
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const local = JSON.parse(fs.readFileSync(new URL('../research/task256/local_round1_fixed.json', import.meta.url), 'utf8'));
const card = (local.streams || []).find(s => (s.url || '').includes('veevcdn'));
const wrapped = new URL(card.url);
// local hostUrl is 127.0.0.1:4596 — rebuild against prod origin for the prod test
const inner = wrapped.searchParams.get('url');
const referer = wrapped.searchParams.get('referer') || '';
console.log('inner veev url:', inner.slice(0, 90) + '…');
console.log('referer param:', referer);

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const prodWrap = `${PROD}/proxy?url=${encodeURIComponent(inner)}&referer=${encodeURIComponent(referer)}`;

async function gs(label, url, extraHeaders = {}) {
  const t0 = Date.now();
  try {
    const resp = await gotScraping({
      url, method: 'GET',
      headers: { Range: 'bytes=0-2047', ...extraHeaders },
      followRedirect: false, timeout: { request: 20000 },
    });
    const body = (resp.rawBody || Buffer.alloc(0));
    const magic = body.subarray(0, 12).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    console.log(`${label} → ${resp.statusCode} ${resp.headers['content-type'] || ''} len=${body.length} ${Math.round((Date.now() - t0) / 100) / 10}s magic="${magic}"`);
  } catch (e) { console.log(`${label} → ERR ${e.message} (${Math.round((Date.now() - t0) / 100) / 10}s)`); }
}

// 1) got-scraping direct (chrome TLS class, like the proxy uses)
await gs('1. got-scraping direct+UA ', inner, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', referer: 'https://veev.to/' });
// 2) plain curl direct (node-fetch/curl TLS class — expect 403 per Task 181)
try {
  const out = execSync(`curl -s -o /dev/null -w "%{http_code} %{content_type}" --max-time 20 -r 0-2047 -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" "${inner}"`, { timeout: 25000 }).toString();
  console.log(`2. curl direct+UA        → ${out}`);
} catch (e) { console.log('2. curl direct → ERR', e.message.slice(0, 80)); }
// 3) through the LOCAL proxy
const localWrap = `http://127.0.0.1:4596/proxy?url=${encodeURIComponent(inner)}&referer=${encodeURIComponent(referer)}`;
await gs('3. LOCAL /proxy          ', localWrap);
// 4) through the PROD proxy (the player's actual path)
await gs('4. PROD /proxy           ', prodWrap);
process.exit(0);
