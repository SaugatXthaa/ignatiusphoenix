#!/usr/bin/env node
// Task 259 — driveseed POST generate contract: /file/{id} + /mfile/{id}
import { gotScraping } from 'got-scraping';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const fileId = process.argv[2] || 'Q5mIMwrEnB6TU0DUhydy';

async function probe(label, url, form) {
  try {
    const r = await gotScraping({
      url, method: 'POST',
      headers: { 'user-agent': UA, 'x-token': 'driveseed.org', referer: `https://driveseed.org/file/${fileId}`, 'x-requested-with': 'XMLHttpRequest' },
      form, timeout: { request: 25000 }, throwHttpErrors: false,
      headerGeneratorOptions: { browsers: ['chrome'], devices: ['desktop'] },
    });
    const b = String(r.body || '');
    console.log(`${label}: ${r.statusCode} ct=${r.headers['content-type']} len=${b.length}`);
    console.log('  body:', b.slice(0, 300).replace(/\s+/g, ' '));
    try {
      const j = JSON.parse(b);
      if (j.url) {
        console.log('  → probing url:', String(j.url).slice(0, 100));
        const pr = await fetch(j.url, { headers: { 'user-agent': UA, range: 'bytes=0-63' }, signal: AbortSignal.timeout(20000) });
        const buf = Buffer.from(await pr.arrayBuffer());
        console.log(`  → PROBE ${pr.status} ct=${pr.headers.get('content-type')} cr=${pr.headers.get('content-range')} magic=${buf.subarray(0, 8).toString('hex')} ${JSON.stringify(buf.subarray(0, 12).toString('latin1'))}`);
      }
    } catch { /* not json */ }
  } catch (e) {
    console.log(`${label}: ERR ${String(e.message || e).slice(0, 80)}`);
  }
}

await probe('POST /file/{id} action=direct', `https://driveseed.org/file/${fileId}`, { action: 'direct', key: fileId, action_token: '' });
await probe('POST /file/{id} action=original', `https://driveseed.org/file/${fileId}`, { action: 'original', key: fileId, action_token: '' });
await probe('POST /mfile/{id} action=instant', `https://driveseed.org/mfile/${fileId}`, { action: 'instant', key: fileId, action_token: '' });
process.exit(0);
