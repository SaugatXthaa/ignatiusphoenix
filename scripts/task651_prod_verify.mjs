// Task 651: player-shaped byte-walk of a /dl card, N runs, capturing the full redirect chain.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const DL = process.argv[2];
const RUNS = Number(process.argv[3] || 3);
const UA = 'libmpv';
async function walkOnce(run) {
  const t0 = Date.now();
  let url = DL;
  const chain = [];
  try {
    for (let hop = 0; hop < 6; hop++) {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, Range: 'bytes=0-1023', Referer: BASE },
        redirect: 'manual',
        signal: AbortSignal.timeout(65000),
      });
      const dt = Date.now() - t0;
      chain.push({ hop, url: url.slice(0, 150), status: r.status, ct: r.headers.get('content-type'), cr: r.headers.get('content-range'), cl: r.headers.get('content-length'), loc: (r.headers.get('location') || '').slice(0, 150), retryAfter: r.headers.get('retry-after'), dt });
      if (r.status === 301 || r.status === 302 || r.status === 307 || r.status === 308) {
        const loc = r.headers.get('location');
        url = new URL(loc, url).href;
        // ffmpeg: on redirect it re-sends Range but drops our Referer unless the redirect chain sets one.
        continue;
      }
      if (r.ok) {
        const buf = await r.arrayBuffer();
        const bytes = new Uint8Array(buf.slice(0, 16));
        chain.push({ magic: Array.from(bytes).map(b => String.fromCharCode(b)).join('').replace(/[^\x20-\x7e]/g, '.'), gotBytes: buf.byteLength });
      }
      break;
    }
  } catch (e) {
    chain.push({ error: String(e?.message || e).slice(0, 120), dt: Date.now() - t0 });
  }
  console.log(`--- run ${run} (${Date.now() - t0}ms wall) ---`);
  for (const c of chain) console.log(JSON.stringify(c));
}
for (let i = 1; i <= RUNS; i++) await walkOnce(i);
