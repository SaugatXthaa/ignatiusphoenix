// Task 287 v2 — walk the tree from prod vantage using the `head` field.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const TMDB = process.argv[2] || '693134';
const TYPE = process.argv[3] || 'movie';

async function rawfetch(url, origin, referer) {
  const q = new URLSearchParams({ url, maxbytes: '65536' });
  if (origin) { q.set('origin', origin); q.set('referer', referer); }
  const r = await fetch(`${PROD}/debug/rawfetch?${q}`);
  return await r.json(); // { ok, status, bytes, ct, head }
}

const j = await (await fetch(`${PROD}/debug/source/atlantic?type=${TYPE}&id=tmdb:${TMDB}&full=1`)).json();
console.log('prod cards:', j.count);
if (!j.count) { (j.logs || []).slice(-4).forEach(l => console.log(l)); process.exit(1); }

for (const card of j.results) {
  console.log('\n=== PROD CARD:', card.meta?.title);
  const cu = new URL(card.url);
  const raw = cu.searchParams.get('url');
  const origin = cu.searchParams.get('origin') || '';
  const referer = cu.searchParams.get('referer') || '';

  const m = await rawfetch(raw, origin, referer);
  const master = m.head || '';
  console.log(`  master: ${m.status} bytes=${m.bytes} ct=${m.ct}`);
  if (!master.startsWith('#EXTM3U')) { console.log('  NOT M3U8:', master.slice(0, 80)); continue; }
  const lines = master.split('\n').map(l => l.trim());
  let child = '';
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('#EXT-X-STREAM-INF')) {
      for (let k = i + 1; k < lines.length; k++) if (lines[k] && !lines[k].startsWith('#')) { child = lines[k]; break; }
      break;
    }
  }
  if (!child) { console.log('  (flat or brand line):', lines.slice(0, 6).join(' | ').slice(0, 200)); continue; }
  const childAbs = child.startsWith('http') ? child : new URL(child, raw).href;
  console.log('  child:', childAbs.slice(0, 100));
  const c = await rawfetch(childAbs, origin, referer);
  const childBody = c.head || '';
  console.log(`  child: ${c.status} bytes=${c.bytes} ct=${c.ct}`);
  if (!childBody.startsWith('#EXTM3U')) { console.log('  child NOT M3U8:', childBody.slice(0, 80)); continue; }
  const segs = childBody.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const durs = [...childBody.matchAll(/#EXTINF:([\d.]+)/g)].map(x => parseFloat(x[1]));
  console.log('  segs(64k window):', segs.length, 'sum-dur:', durs.reduce((a, b) => a + b, 0).toFixed(1));
  console.log('  seg0:', (segs[0] || '').slice(0, 110));
  console.log('  seg0 host:', segs[0] ? new URL(segs[0]).host : '-');
  if (segs[0]) {
    const s0 = await rawfetch(new URL(segs[0], childAbs).href, origin, referer);
    console.log(`  seg0 fetch: ${s0.status} bytes=${s0.bytes} ct=${s0.ct} headHex=${Buffer.from((s0.head || ''), 'binary').subarray(0, 8).toString('hex')}`);
    console.log('  seg0 head raw:', JSON.stringify((s0.head || '').slice(0, 60)));
  }
}
