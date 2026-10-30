// Task 256 round 2: liveness-test the fresh R2 mints from prod debug/source,
// plus sample the non-R2 hosts in the same response (pixeldrain/FSL/HubCDN).
// Probe = GET with a 2KB Range (unsigned header, SigV4 query auth unaffected).
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const file = new URL('../research/task256/prod_cinewave_full.json', import.meta.url);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const results = d.results || [];

const r2 = results.filter(r => /r2\.cloudflarestorage|r2\.dev/.test(r.url || ''));
const others = results.filter(r => !/r2\.cloudflarestorage|r2\.dev/.test(r.url || '') && /^https?:/.test(r.url || ''));

async function probe(label, url) {
  try {
    const resp = await gotScraping({
      url,
      method: 'GET',
      headers: { Range: 'bytes=0-2047' },
      followRedirect: false,
      timeout: { request: 20000 },
    });
    const body = resp.rawBody ? resp.rawBody.subarray(0, 120).toString('utf8') : '';
    console.log(`${label} → ${resp.statusCode} ${resp.headers['content-type'] || ''} len=${(resp.rawBody || []).length} :: ${body.replace(/\n/g, ' ').slice(0, 100)}`);
    return resp.statusCode;
  } catch (e) {
    console.log(`${label} → ERR ${e.message}`);
    return -1;
  }
}

console.log(`=== R2 mints: ${r2.length}`);
for (const [i, r] of r2.entries()) {
  const u = new URL(r.url);
  console.log(`  key=${u.pathname} amzDate=${u.searchParams.get('X-Amz-Date')} expires=${u.searchParams.get('X-Amz-Expires')}`);
  await probe(`  R2[${i}]`, r.url);
}

console.log(`=== non-R2 direct URLs: ${others.length}`);
const byHost = new Map();
for (const r of others) {
  let h; try { h = new URL(r.url).hostname; } catch { continue; }
  if (!byHost.has(h)) byHost.set(h, r.url);
}
for (const [h, u] of byHost) {
  await probe(`  ${h}`, u);
}
process.exit(0);
