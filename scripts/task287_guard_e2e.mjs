// Task 287 — end-to-end guard test:
// fake-splash upstream → /proxy catch → re-resolve → 302 → fresh real card.
import http from 'http';

const PORT = 7199;
const splashBody = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:9
#EXTINF:8.333,
https://atlantic.st/edge-7a3e91d0/a11/seg_v720_000.ts
#EXTINF:8.333,
https://atlantic.st/edge-7a3e91d0/a11/seg_v720_001.ts
#EXT-X-ENDLIST
`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
  res.end(splashBody);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
console.log('fake splash server on', PORT);

const BASE = 'http://localhost:7161';
const proxyUrl = `${BASE}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${PORT}/splash/master.m3u8`)}&origin=${encodeURIComponent('https://atlantic.st')}&referer=${encodeURIComponent('https://atlantic.st/')}&hls=1&ares=1&aretry=${encodeURIComponent('693134:movie:0:0')}`;

// CASE 1: ares eligible → expect 302 to a fresh card (player follows → real m3u8)
let r = await fetch(proxyUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
const loc = r.headers.get('location') || '';
console.log('\nCASE1 ares=1: status=' + r.status, 'loc=' + loc.slice(0, 100));
if (r.status === 502) {
  const b = await r.text();
  console.log('  502 body:', b);
} else if (loc) {
  const t = Date.now();
  const r2 = await fetch(loc, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'follow' });
  const b2 = await r2.text();
  console.log(`  followed: status=${r2.status} ms=${Date.now() - t} m3u8=${b2.startsWith('#EXTM3U')} len=${b2.length}`);
  const childLine = b2.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
  if (childLine) {
    const cr = await fetch(childLine, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const cb = await cr.text();
    const segs = cb.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    const durs = [...cb.matchAll(/#EXTINF:([\d.]+)/g)].map(x => parseFloat(x[1]));
    console.log(`  fresh tree child: status=${cr.status} segs=${segs.length} dur=${durs.reduce((a, x) => a + x, 0).toFixed(0)}s splash=${/atlantic\.st\/(edge-|test-video)/i.test(cb)}`);
  }
}

// CASE 2: ar=1 (already retried) → expect honest 502, NO second re-resolve
const proxyUrl2 = proxyUrl + '&ar=1';
const t2 = Date.now();
const r3 = await fetch(proxyUrl2, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
const b3 = await r3.text();
console.log(`\nCASE2 ar=1: status=${r3.status} ms=${Date.now() - t2} body=${b3.slice(0, 40)}`);

// CASE 3: non-Atlantic tree with a /edge-/ path — the generic /edge- regex is
// scoped to isAtlanticPayload trees only; verify a NON-atlantic proxy fetch
// with hls=1 passes through (serve the same splash body — must NOT 502).
const r4 = await fetch(`${BASE}/proxy?url=${encodeURIComponent(`http://127.0.0.1:${PORT}/splash/master.m3u8`)}&hls=1`, { headers: { 'User-Agent': 'Mozilla/5.0' }, redirect: 'manual' });
const b4 = await r4.text();
console.log(`\nCASE3 non-atlantic: status=${r4.status} relayed=${b4.startsWith('#EXTM3U')} (must relay, not 502)`);

server.close();
process.exit(0);
