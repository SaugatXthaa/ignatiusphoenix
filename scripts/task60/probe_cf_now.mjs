// Focused: mint fresh resolves until CineFreak 4K lands, then probe the
// range-proxy behavior immediately (same-instance consistency).
import https from 'https';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const get = (u, headers = {}, timeout = 30000) => new Promise((resolve) => {
  const req = https.get(u, { headers: { 'User-Agent': 'Mozilla/5.0', ...headers }, timeout }, (res) => {
    const c = []; let n = 0;
    res.on('data', d => { if (n < 200000) { c.push(d); n += d.length; } else req.destroy(); });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) }));
    res.on('error', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) }));
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', (e) => resolve({ status: 0, headers: {}, body: Buffer.alloc(0), err: String(e && e.message || e) }));
});

let card = null;
for (let round = 0; round < 3 && !card; round++) {
  const d = await (await fetch(`${BASE}/stream/movie/tt37287335.json`, { signal: AbortSignal.timeout(90000) })).json();
  const ss = d.streams || [];
  console.log(`round ${round + 1}: ${ss.length} cards`);
  card = ss.find(s => /cinefreak/i.test((s.behaviorHints || {}).bingeGroup || '') && (s.name || '').includes('4K') && (s.url || '').includes('range-proxy'))
      || ss.find(s => /pantyflix/i.test((s.behaviorHints || {}).bingeGroup || '') && (s.name || '').includes('4K') && (s.url || '').includes('range-proxy'));
  if (!card) { console.log('  no 4K range-proxy card this round; waiting for background fill...'); await wait(35000); }
}
if (!card) { console.log('NO CARD FOUND after 3 rounds'); process.exit(1); }

console.log('card:', card.name, '|', (card.title || '').slice(0, 60));
const u = card.url;
const inner = decodeURIComponent((u.match(/url=([^&]+)/) || [])[1] || '');
console.log('inner host:', (inner.split('/')[2] || ''));

// 1. open request (bytes=0-)
let r = await get(u, { Range: 'bytes=0-' }, 40000);
console.log(`open bytes=0-: ${r.status} cr=${r.headers['content-range'] || '-'} ct=${r.headers['content-type'] || '-'} bytes=${r.body.length} ${r.err || ''}`);
if (r.body.length < 300 && r.body.length > 0) console.log('  body:', r.body.toString().slice(0, 200));

// 2. small seek
r = await get(u, { Range: 'bytes=1000000-1000999' }, 40000);
console.log(`small seek: ${r.status} len=${r.body.length} cr=${r.headers['content-range'] || '-'} ${r.err || ''}`);
if (r.body.length < 300 && r.body.length > 0) console.log('  body:', r.body.toString().slice(0, 200));

// 3. big seek (cue region)
let t = Date.now();
r = await get(u, { Range: 'bytes=20000000000-2000099999' }, 40000);
console.log(`big seek: ${r.status} ${Date.now() - t}ms cr=${r.headers['content-range'] || '-'} ${r.err || ''}`);
if (r.body.length < 300 && r.body.length > 0) console.log('  body:', r.body.toString().slice(0, 200));

// 4. rawfetch the inner URL from Render (is google blocking Render's IP right now?)
const rf = await (await fetch(`${BASE}/debug/rawfetch?url=${encodeURIComponent(inner)}`, { signal: AbortSignal.timeout(40000) })).json();
console.log('rawfetch inner:', JSON.stringify({ status: rf.status, dur: rf.durationMs, bytes: rf.bytes, err: rf.error, head: (rf.head || '').slice(0, 80) }));
