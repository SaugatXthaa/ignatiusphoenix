// Task 223 A2 — prod-side diagnosis: which vidnest stage fails on Render's IP?
// Uses prod /debug/source/cinelite (console capture) + prod /proxy (prod egress probes).
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const AL = 21, EP = 1;

async function jget(url, timeoutMs = 90000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  const body = await r.text();
  try { return { status: r.status, json: JSON.parse(body) }; } catch { return { status: r.status, body }; }
}

// ── 1. prod /debug/source/cinelite — One Piece S1E1 ─────────────────────────
console.log('=== prod /debug/source/cinelite (One Piece S1E1) ===');
const d = await jget(`${PROD}/debug/source/cinelite?type=series&id=tmdb:37854:1:1&wait=8000`);
console.log(`status=${d.status} count=${d.json?.count} durationMs=${d.json?.durationMs}`);
for (const l of d.json?.logs || []) console.log(`  log: ${l}`);
for (const r of d.json?.results || []) console.log(`  card: ${r.url} fmt=${r.format} server=${r.meta?.serverName}`);

// ── 2. fresh API + master from sandbox, then probe both through prod /proxy ──
const { gotScraping } = await import('got-scraping');
const api = `https://new.vidnest.fun/hianime/anime/${AL}/${EP}/sub`;
const r = await gotScraping({
  url: api,
  headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' },
  throwHttpErrors: false, timeout: { request: 15000 },
});
const apiBody = String(r.body || '');
console.log(`\nsandbox API → ${r.statusCode} len=${apiBody.length}`);

let master = '';
if (r.statusCode === 200 && apiBody.includes('"data"')) {
  const ALPHABET = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
  const j = JSON.parse(apiBody);
  const table = new Uint8Array(256);
  for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i;
  const str = j.encrypted ? (j.data || '') : '';
  const bytes = new Uint8Array(str.length);
  let n = 0;
  for (let a = 0; a < str.length; a += 4) {
    const l = table[str.charCodeAt(a)] ?? 64, u = table[str.charCodeAt(a + 1)] ?? 64;
    const dd = table[str.charCodeAt(a + 2)] ?? 64, h = table[str.charCodeAt(a + 3)] ?? 64;
    bytes[n++] = l << 2 | u >> 4;
    if (dd !== 64) bytes[n++] = (u & 15) << 4 | dd >> 2;
    if (h !== 64) bytes[n++] = (dd & 3) << 6 | h;
  }
  const decoded = JSON.parse(Buffer.from(bytes.subarray(0, n)).toString('utf-8'));
  master = decoded?.sources?.[0]?.file || '';
  console.log(`master=${master}`);
}

console.log('\n=== prod /proxy egress probes ===');
// (a) vidnest API through prod's IP — pass the SAME payload via POST? No —
// /proxy is GET-only. GET the API URL directly through the proxy.
const enc = encodeURIComponent;
const p1 = await jget(`${PROD}/proxy?url=${enc(api)}&forceHls=1`, 40000);
console.log(`prod /proxy → vidnest API: status=${p1.status}`);
const p1body = p1.json ? JSON.stringify(p1.json) : (p1.body || '');
console.log(`  body head: ${p1body.slice(0, 250).replace(/\n/g, ' ')}`);

if (master) {
  const p2 = await jget(`${PROD}/proxy?url=${enc(master)}&referer=${enc('https://megaplay.buzz/')}`, 40000);
  const p2body = p2.json ? JSON.stringify(p2.json) : (p2.body || '');
  console.log(`prod /proxy → master.m3u8: status=${p2.status} body-head: ${p2body.slice(0, 160).replace(/\n/g, ' ')}`);
  // and WITHOUT referer, to see if the master gate is referer-only
  const p3 = await jget(`${PROD}/proxy?url=${enc(master)}`, 40000);
  const p3body = p3.json ? JSON.stringify(p3.json) : (p3.body || '');
  console.log(`prod /proxy → master NO-referer: status=${p3.status} body-head: ${p3body.slice(0, 160).replace(/\n/g, ' ')}`);
}

// ── 3. prod /debug/source/cinelite with fresh cache — second look at logs ──
console.log('\n=== second prod debug (fresh probe, non-cached path) ===');
await new Promise((s) => setTimeout(s, 3000));
const d2 = await jget(`${PROD}/debug/source/cinelite?type=series&id=tmdb:37854:1:2&wait=8000`); // ep2 to dodge caches
console.log(`count=${d2.json?.count}`);
for (const l of d2.json?.logs || []) console.log(`  log: ${l}`);
for (const rr of d2.json?.results || []) console.log(`  card: ${rr.url?.slice(0, 100)} server=${rr.meta?.serverName}`);
