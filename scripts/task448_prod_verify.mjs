// Task 448 PRODUCTION verification: gotaku end-to-end on Render
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

async function j(url, ms = 100000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  return { status: r.status, body: await r.json().catch(() => null), ct: r.headers.get('content-type') };
}
async function t(url, ms = 100000) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  return { status: r.status, body: await r.text() };
}

console.log('=== 1) health ===');
const h = await j(`${PROD}/health`);
console.log(h.body.version, '| sources:', h.body.sources?.length, '| gotaku in roster:', h.body.sources?.includes('gotaku'));

console.log('=== 2) AoT S1E1 debug/source ===');
const a = await j(`${PROD}/debug/source/gotaku?type=series&id=tmdb:1429:1:1`);
console.log('count:', a.body.count, 'ms:', a.body.durationMs, '|', (a.body.results || []).map((x) => x.meta?.title?.slice(0, 60)).join(' | '));
const embedUrl = a.body.results?.[0]?.url;

console.log('=== 3) card route via real extractor flow (debug/stream single source) ===');
// Use the /stream shape with all sources but only assert gotaku presence —
// heavy; instead verify the extractor chain directly: mint the card by
// running the production /gotaku route from the debug embed URL via a
// manual extractor-equivalent payload (the extractor payload shape is
// deterministic: {e,t,k:'master'}).
const payload = Buffer.from(JSON.stringify({ e: 'vt4s76', t: 'hard_sub', k: 'master' })).toString('base64url');
// The signature is deployment-scoped — we cannot mint it offline. Instead:
// fetch the REAL /stream response and find the gotaku card.
console.log('embed url:', embedUrl);
console.log('streaming /stream/series/tmdb:1429:1:1.json (this runs all sources, up to ~60s)...');
const s0 = Date.now();
const st = await t(`${PROD}/stream/series/tmdb:1429:1:1.json`, 120000);
const dur = ((Date.now() - s0) / 1000).toFixed(1);
let stj = null;
try { stj = JSON.parse(st.body); } catch { }
const streams = stj?.streams || [];
const gk = streams.filter((s) => (s.title || '').includes('Gotaku') || (s.url || '').includes('/gotaku/'));
console.log(`/stream: HTTP ${st.status} in ${dur}s, total streams ${streams.length}, gotaku cards ${gk.length}`);
for (const c of gk) console.log('  -', (c.title || '').slice(0, 70), '|', String(c.url || '').slice(0, 110));

if (gk.length) {
  const masterUrl = gk.find((c) => String(c.url).includes('/gotaku/hls/'))?.url;
  if (masterUrl) {
    console.log('=== 4) master route on prod ===');
    const m = await t(masterUrl);
    const variants = (m.body.match(/gotaku\/hls\//g) || []).length;
    console.log('master:', m.status, '| child variant URLs:', variants);
    console.log(m.body.split('\n').slice(0, 4).join('\n').slice(0, 260));
    const vline = m.body.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http') && l.includes('/gotaku/hls/'));
    if (vline) {
      console.log('=== 5) variant route ===');
      const v = await t(vline);
      const segs = (v.body.match(/gotaku\/seg\//g) || []).length;
      console.log('variant:', v.status, '| segment URLs:', segs);
      const sline = v.body.split('\n').map((l) => l.trim()).find((l) => l.startsWith('http') && l.includes('/gotaku/seg/'));
      if (sline) {
        console.log('=== 6) segment route (Range) ===');
        const r = await fetch(sline, { headers: { Range: 'bytes=0-3999' }, signal: AbortSignal.timeout(90000) });
        const buf = Buffer.from(await r.arrayBuffer());
        let hits = 0, n = 0;
        for (let i = 0; i + 188 <= buf.length; i += 188) { n++; if (buf[i] === 0x47) hits++; }
        console.log('segment:', r.status, '| range:', r.headers.get('content-range'), '| TS sync:', `${hits}/${n}`, hits >= n - 1 ? '<<< CLEAN TS ON RENDER' : 'BROKEN');
      }
    }
  }
}
console.log('PROD VERIFY COMPLETE');
