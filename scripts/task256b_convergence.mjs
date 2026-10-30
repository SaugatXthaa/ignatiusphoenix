// Task 256 round 2: prove the round-1 fail-open + convergence on prod,
// and liveness-test the exact R2 URLs the prod /stream shipped.
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const saved = JSON.parse(fs.readFileSync(new URL('../research/task256/prod_stream_obs.json', import.meta.url), 'utf8'));
const streams = saved.streams || [];
const r2 = streams.filter(s => /r2\.cloudflarestorage|r2\.dev/.test(s.url || ''));
console.log(`saved prod /stream round: ${streams.length} streams, ${r2.length} R2 cards`);

async function probe(label, url) {
  try {
    const resp = await gotScraping({ url, method: 'GET', headers: { Range: 'bytes=0-2047' }, followRedirect: false, timeout: { request: 15000 } });
    const body = (resp.rawBody || Buffer.alloc(0)).subarray(0, 100).toString('utf8').replace(/\n/g, ' ');
    console.log(`${label} → ${resp.statusCode} :: ${body.slice(0, 80)}`);
  } catch (e) { console.log(`${label} → ERR ${e.message}`); }
}

for (const [i, s] of r2.entries()) await probe(`shipped R2[${i}]`, s.url);

// convergence: hit /stream twice more, count R2 cards each time
for (let round = 1; round <= 2; round++) {
  const t0 = Date.now();
  const resp = await gotScraping({ url: `${BASE}/stream/movie/tt37287335.json`, timeout: { request: 120000 } });
  const d = JSON.parse(resp.body);
  const ss = d.streams || [];
  const r2n = ss.filter(s => /r2\.cloudflarestorage|r2\.dev/.test(s.url || '')).length;
  console.log(`round ${round}: ${Math.round((Date.now() - t0) / 1000)}s, ${ss.length} streams, R2 cards = ${r2n}`);
}
process.exit(0);
