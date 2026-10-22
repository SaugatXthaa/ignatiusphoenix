// Task 256 — measure the live 404 epidemic across obsession card families.
// For each probed source's returned cards: follow the first hop (drive/redirector)
// and classify the FINAL media URL's availability (R2 presigned = GET status).
// Run from repo root: node scripts/task256_r2_epidemic.mjs
import { gotScraping } from 'got-scraping';
import fs from 'node:fs';

const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const SOURCES = ['fourkhdhubone', 'hdhub4uv2', 'stellar', 'cinewave'];
const ID = 'tt37287335'; // Obsession (2025)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function classifyHost(u) {
  try { return new URL(u).host; } catch { return 'invalid'; }
}

async function headStatus(url, extraHeaders = {}) {
  const ac = AbortSignal.timeout(15000);
  try {
    const r = await fetch(url, {
      method: 'HEAD', redirect: 'manual', signal: ac,
      headers: { 'user-agent': UA, ...extraHeaders },
    });
    return r.status;
  } catch (e) {
    if (e.name === 'TimeoutError' || ac.aborted || e.name === 'AbortError') return 'TIMEOUT';
    return 'ERR:' + (e.cause?.code || e.code || e.message).slice(0, 40);
  }
}

const out = {};
for (const s of SOURCES) {
  const raw = fs.readFileSync(`research/task256/probes/${s}.json`, 'utf8');
  const d = JSON.parse(raw);
  const results = d.results || [];
  const rows = [];
  const seen = new Set();
  for (const r of results) {
    const url = r.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const host = classifyHost(url);
    let firstStatus = await headStatus(url);
    let note = '';
    // follow one manual hop for redirectors/drives to see the final target class
    if (typeof firstStatus === 'number' && firstStatus >= 300 && firstStatus < 400) {
      const loc = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { 'user-agent': UA } })
        .then(r => r.headers.get('location') || '').catch(() => '');
      note = '-> ' + loc.slice(0, 90);
      if (loc) firstStatus = await headStatus(loc);
    }
    rows.push({ host, status: firstStatus, note });
  }
  const summary = {};
  for (const r of rows) {
    const k = `${r.host} => ${r.status}`;
    summary[k] = (summary[k] || 0) + 1;
  }
  out[s] = { total: results.length, unique: rows.length, summary, rows };
  console.log(`\n=== ${s}: ${results.length} cards, ${rows.length} unique ===`);
  for (const [k, v] of Object.entries(summary)) console.log(`  ${v}x  ${k}`);
}
fs.writeFileSync('research/task256/r2_epidemic_results.json', JSON.stringify(out, null, 2));
console.log('\nsaved research/task256/r2_epidemic_results.json');
process.exit(0);
