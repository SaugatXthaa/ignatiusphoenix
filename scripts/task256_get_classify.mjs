// Task 256 v2 — GET+Range availability classification of obsession cards.
// HEAD is meaningless on S3-presigned GET URLs; use GET with bytes=0-0.
import fs from 'node:fs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function probe(url, depth = 0) {
  const ac = AbortSignal.timeout(15000);
  try {
    const r = await fetch(url, {
      method: 'GET', redirect: 'manual', signal: ac,
      headers: { 'user-agent': UA, range: 'bytes=0-0' },
    });
    const loc = r.headers.get('location') || '';
    const ct = (r.headers.get('content-type') || '').slice(0, 40);
    if (r.status >= 300 && r.status < 400 && loc && depth < 3) {
      const next = await probe(new URL(loc, url).href, depth + 1);
      return { ...next, via: [`${r.status} -> ${loc.slice(0, 80)}`, ...(next.via || [])] };
    }
    // drain tiny body
    try { await r.arrayBuffer(); } catch {}
    return { status: r.status, ct, via: [] };
  } catch (e) {
    const code = e.cause?.code || e.code || e.message || '';
    if (e.name === 'TimeoutError' || e.name === 'AbortError' || /timeout/i.test(code)) return { status: 'TIMEOUT', ct: '', via: [] };
    return { status: 'ERR:' + String(code).slice(0, 36), ct: '', via: [] };
  }
}

const file = process.argv[2];
const maxPerHost = Number(process.argv[3] || 999);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const results = d.results || [];
const seen = new Set();
const rows = [];
for (const r of results) {
  if (!r.url) continue;
  let host; try { host = new URL(r.url).host; } catch { continue; }
  if (seen.has(host + new URL(r.url).pathname)) continue;
  const count = rows.filter(x => x.host === host).length;
  if (count >= maxPerHost) continue;
  seen.add(host + new URL(r.url).pathname);
  const p = await probe(r.url);
  rows.push({ host, status: p.status, ct: p.ct, via: p.via });
  console.log(`${p.status}\t${p.ct}\t${host}${p.via.length ? '  VIA ' + p.via.join(' | ').slice(0, 110) : ''}`);
}
const summary = {};
for (const r of rows) summary[r.status] = (summary[r.status] || 0) + 1;
console.log('\nSUMMARY', JSON.stringify(summary));
process.exit(0);
