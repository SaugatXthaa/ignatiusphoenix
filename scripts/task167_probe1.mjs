// Task 167: user-reported regressions — Atlantic playback error (screenshot:
// ffmpeg/demuxer hls first-segment failure on Obsession 4K) + dexter zero streams.
// Probe 1: isolated prod probes + direct upstream health.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const get = async (url, timeout = 115000, extra = {}) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), ...extra });
  const text = await r.text().catch(() => '');
  return { status: r.status, text, headers: Object.fromEntries(r.headers) };
};

// ---------- A. dexter direct upstream health (from sandbox egress) ----------
console.log('=== A. dexter.pw direct API health (sandbox egress) ===');
{
  // Inception tmdb 27205; Frieren tv episode
  for (const [label, path] of [
    ['movie/27205 (Inception)', '/api/movie/27205'],
    ['subs list movie', '/api/subs/list/movie/27205'],
  ]) {
    try {
      const t0 = Date.now();
      const r = await fetch(`https://dexter.pw${path}`, {
        headers: { 'User-Agent': UA, 'Accept': 'application/json' },
        signal: AbortSignal.timeout(20000),
      });
      const body = await r.text();
      console.log(`${label}: HTTP ${r.status} ${Date.now() - t0}ms len=${body.length} head=${body.slice(0, 120).replace(/\n/g, ' ')}`);
    } catch (e) {
      console.log(`${label}: FAIL ${e?.message || e}`);
    }
    await sleep(1500);
  }
}

// ---------- B. dexter isolated prod probe ----------
console.log('\n=== B. /debug/source/dexter isolated (prod) ===');
{
  const r = await get(`${PROD}/debug/source/dexter?type=movie&id=tt1375666`, 115000);
  let j = null; try { j = JSON.parse(r.text); } catch {}
  console.log(`movie Inception: HTTP ${r.status} count=${j?.count} dur=${j?.durationMs} timedOut=${j?.timedOut}`);
  console.log(`logs: ${(j?.logs || []).slice(-8).join(' | ')}`);
  if (j?.streams?.length) {
    for (const s of j.streams.slice(0, 3)) console.log(`  card: ${(s.name || '').slice(0, 80)}`);
  }
}
await sleep(6000);
{
  // Frieren S1E1 — anime sub/dub lane
  const r = await get(`${PROD}/debug/source/dexter?type=series&id=tt22248376:1:1`, 115000);
  let j = null; try { j = JSON.parse(r.text); } catch {}
  console.log(`series Frieren S1E1: HTTP ${r.status} count=${j?.count} dur=${j?.durationMs} timedOut=${j?.timedOut}`);
  console.log(`logs: ${(j?.logs || []).slice(-8).join(' | ')}`);
}

// ---------- C. atlantic isolated prod probe (Obsession = user's title) ----------
console.log('\n=== C. /debug/source/atlantic isolated (prod) ===');
let atlCards = [];
{
  const r = await get(`${PROD}/debug/source/atlantic?type=movie&id=tt37287335`, 115000);
  let j = null; try { j = JSON.parse(r.text); } catch {}
  console.log(`movie Obsession: HTTP ${r.status} count=${j?.count} dur=${j?.durationMs} timedOut=${j?.timedOut}`);
  console.log(`logs: ${(j?.logs || []).slice(-10).join(' | ')}`);
  atlCards = j?.streams || [];
  for (const s of atlCards) console.log(`  card: ${(s.title || s.name || '').slice(0, 90)}\n        ${String(s.url).slice(0, 140)}`);
}

// ---------- D. Atlantic play-chain walk (exactly like a player) ----------
console.log('\n=== D. Atlantic play-chain walk ===');
if (atlCards.length) {
  const card = atlCards[0];
  const cardUrl = typeof card.url === 'string' ? card.url : card.url?.href;
  console.log(`step1 master: ${cardUrl.slice(0, 150)}`);
  const m = await get(cardUrl, 60000, { headers: { 'User-Agent': UA, 'Accept': '*/*' } });
  console.log(`  HTTP ${m.status} ct=${(m.headers['content-type'] || '').slice(0, 40)} len=${m.text.length}`);
  const head = m.text.slice(0, 400);
  console.log(`  head: ${head.replace(/\n/g, ' ⏎ ').slice(0, 380)}`);
  const isM3u8 = m.text.trim().startsWith('#EXTM3U');
  console.log(`  isM3u8=${isM3u8}`);
  if (isM3u8) {
    // find child playlist lines + key lines
    const lines = m.text.split('\n').map(l => l.trim());
    const keyLine = lines.find(l => l.startsWith('#EXT-X-KEY'));
    if (keyLine) console.log(`  KEY: ${keyLine.slice(0, 200)}`);
    const child = lines.find(l => l && !l.startsWith('#'));
    if (child) {
      console.log(`step2 child: ${child.slice(0, 150)}`);
      await sleep(3000);
      const c = await get(child, 60000, { headers: { 'User-Agent': UA, 'Accept': '*/*' } });
      console.log(`  HTTP ${c.status} ct=${(c.headers['content-type'] || '').slice(0, 40)} len=${c.text.length}`);
      console.log(`  head: ${c.text.slice(0, 300).replace(/\n/g, ' ⏎ ')}`);
      const cIsM3u8 = c.text.trim().startsWith('#EXTM3U');
      if (cIsM3u8) {
        const clines = c.text.split('\n').map(l => l.trim());
        const ckey = clines.find(l => l.startsWith('#EXT-X-KEY'));
        if (ckey) {
          const km = /URI="([^"]+)"/.exec(ckey);
          if (km) {
            console.log(`step3 AES key: ${km[1].slice(0, 150)}`);
            await sleep(3000);
            const k = await get(km[1], 45000, { headers: { 'User-Agent': UA, 'Accept': '*/*' } });
            const kb = Buffer.from(await (await fetch(km[1], { signal: AbortSignal.timeout(45000) })).arrayBuffer());
            console.log(`  HTTP ${k.status} ct=${(k.headers['content-type'] || '').slice(0, 40)} bytes=${kb.length} headHex=${kb.subarray(0, 8).toString('hex')}`);
          }
        }
        const seg = clines.find(l => l && !l.startsWith('#'));
        if (seg) {
          console.log(`step4 first segment: ${seg.slice(0, 150)}`);
          await sleep(3000);
          const t0 = Date.now();
          const sres = await fetch(seg, { headers: { 'User-Agent': UA, 'Accept': '*/*' }, signal: AbortSignal.timeout(45000) });
          const buf = Buffer.from(await sres.arrayBuffer());
          console.log(`  HTTP ${sres.status} ct=${(sres.headers.get('content-type') || '').slice(0, 40)} bytes=${buf.length} ${Date.now() - t0}ms`);
          console.log(`  magic: ${buf.subarray(0, 16).toString('hex')} ascii=${JSON.stringify(buf.subarray(0, 24).toString('latin1').replace(/[^\x20-\x7e]/g, '.'))}`);
        }
      }
    }
  }
} else {
  console.log('no atlantic cards to walk');
}
console.log('\nDONE');
