// Task 167 probe 2: Atlantic full play-chain walk + dexter merged-path check
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const get = async (url, timeout = 115000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': UA, 'Accept': '*/*' } });
  const text = await r.text().catch(() => '');
  return { status: r.status, text, headers: Object.fromEntries(r.headers) };
};

// ---------- A. Atlantic full cards ----------
console.log('=== A. atlantic full cards (Obsession tt37287335) ===');
let cards = [];
{
  const r = await get(`${PROD}/debug/source/atlantic?type=movie&id=tt37287335&full=1`, 115000);
  let j = null; try { j = JSON.parse(r.text); } catch {}
  console.log(`HTTP ${r.status} count=${j?.count} dur=${j?.durationMs}`);
  cards = j?.results || [];
  for (const c of cards) console.log(`  [${c.format}] ${c.url}\n      meta.title: ${c.meta?.title}`);
}
if (!cards.length) { console.log('NO CARDS — stop'); process.exit(0); }

// ---------- B. walk the chain like a player ----------
console.log('\n=== B. play-chain walk ===');
const segHeaders = { 'User-Agent': UA, 'Accept': '*/*' };
for (let ci = 0; ci < Math.min(cards.length, 2); ci++) {
  const cardUrl = cards[ci].url;
  console.log(`\n--- card ${ci}: ${cardUrl.slice(0, 110)}...`);
  const m = await get(cardUrl, 60000);
  console.log(`  master: HTTP ${m.status} ct=${(m.headers['content-type'] || '').slice(0, 40)} len=${m.text.length} m3u8=${m.text.trim().startsWith('#EXTM3U')}`);
  console.log(`  body head: ${m.text.slice(0, 500).replace(/\n/g, ' ⏎ ').slice(0, 480)}`);
  if (!m.text.trim().startsWith('#EXTM3U')) continue;
  const lines = m.text.split('\n').map(l => l.trim());
  const keyLine = lines.find(l => l.startsWith('#EXT-X-KEY'));
  if (keyLine) console.log(`  master KEY: ${keyLine.slice(0, 220)}`);
  const child = lines.find(l => l && !l.startsWith('#'));
  if (!child) { console.log('  no child line'); continue; }
  console.log(`  child: ${child.slice(0, 130)}`);
  await sleep(2500);
  const c = await get(child, 60000);
  console.log(`  child: HTTP ${c.status} ct=${(c.headers['content-type'] || '').slice(0, 40)} len=${c.text.length} m3u8=${c.text.trim().startsWith('#EXTM3U')}`);
  console.log(`  child head: ${c.text.slice(0, 600).replace(/\n/g, ' ⏎ ').slice(0, 580)}`);
  if (!c.text.trim().startsWith('#EXTM3U')) continue;
  const clines = c.text.split('\n').map(l => l.trim());
  // key
  const ckey = clines.find(l => l.startsWith('#EXT-X-KEY'));
  if (ckey) {
    const km = /URI="([^"]+)"/.exec(ckey);
    if (km) {
      console.log(`  child KEY: ${ckey.slice(0, 220)}`);
      await sleep(2500);
      try {
        const kr = await fetch(km[1], { headers: segHeaders, signal: AbortSignal.timeout(45000) });
        const kb = Buffer.from(await kr.arrayBuffer());
        console.log(`  key fetch: HTTP ${kr.status} ct=${kr.headers.get('content-type')} bytes=${kb.length} hex=${kb.subarray(0, 8).toString('hex')}`);
      } catch (e) { console.log(`  key fetch FAIL: ${e?.message || e}`); }
    }
  }
  // first segment
  const seg = clines.find(l => l && !l.startsWith('#'));
  if (seg) {
    console.log(`  first segment: ${seg.slice(0, 130)}`);
    await sleep(2500);
    const t0 = Date.now();
    try {
      const sr = await fetch(seg, { headers: segHeaders, signal: AbortSignal.timeout(60000) });
      const buf = Buffer.from(await sr.arrayBuffer());
      console.log(`  segment: HTTP ${sr.status} ct=${sr.headers.get('content-type')} bytes=${buf.length} ${Date.now() - t0}ms magic=${buf.subarray(0, 12).toString('hex')}`);
      console.log(`  ascii head: ${JSON.stringify(buf.subarray(0, 40).toString('latin1').replace(/[^\x20-\x7e]/g, '.'))}`);
    } catch (e) { console.log(`  segment FAIL ${Date.now() - t0}ms: ${e?.message || e}`); }
  }
  // second segment too (first may be init)
  const segs = clines.filter(l => l && !l.startsWith('#'));
  if (segs.length > 1) {
    await sleep(2500);
    try {
      const sr = await fetch(segs[1], { headers: segHeaders, signal: AbortSignal.timeout(60000) });
      const buf = Buffer.from(await sr.arrayBuffer());
      console.log(`  segment[1]: HTTP ${sr.status} bytes=${buf.length} magic=${buf.subarray(0, 12).toString('hex')}`);
    } catch (e) { console.log(`  segment[1] FAIL: ${e?.message || e}`); }
  }
}

// ---------- C. dexter merged user-visible path ----------
console.log('\n=== C. dexter merged /stream (Inception tt1375666) ===');
{
  const r = await get(`${PROD}/stream/movie/tt1375666.json`, 115000);
  let j = null; try { j = JSON.parse(r.text); } catch {}
  const all = j?.streams || [];
  const dx = all.filter(s => /dexter/i.test(s.name || s.title || ''));
  console.log(`HTTP ${r.status} total=${all.length} dexter=${dx.length}`);
  for (const d of dx.slice(0, 6)) console.log(`  ${d.title || d.name}`);
}
console.log('\nDONE');
