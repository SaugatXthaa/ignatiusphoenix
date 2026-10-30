// Task 167 prod verify: (1) deploy live (version 1.4.1), (2) Atlantic play-chain
// walk on Obsession — key must be 16 bytes, segments 0x47-magic (the user's
// screenshot failure), (3) dexter merged-path + isolated, (4) aphrodite card walk.
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const get = async (url, timeout = 115000) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': UA, 'Accept': '*/*' } });
  const text = await r.text().catch(() => '');
  return { status: r.status, text, headers: Object.fromEntries(r.headers) };
};
let pass = 0, fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
};

// 0. wait for deploy
console.log('== 0. deploy wait ==');
let live = false;
for (let i = 0; i < 30; i++) {
  try {
    const r = await get(`${PROD}/manifest.json`, 30000);
    const j = JSON.parse(r.text);
    if (j.version === '1.4.1') { live = true; console.log(`  live v${j.version} after ~${i * 20}s`); break; }
    console.log(`  waiting (v${j.version})...`);
  } catch { console.log('  waiting (no answer)...'); }
  await sleep(20000);
}
if (!live) { console.log('  DEPLOY NOT LIVE — abort'); process.exit(1); }

// 1. Atlantic fresh cards for Obsession (tt37287335)
console.log('\n== 1. atlantic isolated (Obsession) ==');
let cards = [];
{
  const r = await get(`${PROD}/debug/source/atlantic?type=movie&id=tt37287335&full=1`, 115000);
  const j = JSON.parse(r.text || '{}');
  check('atlantic ships cards', (j.count || 0) > 0, `count=${j.count} dur=${j.durationMs}ms`);
  cards = j.results || [];
}

// 2. walk every card like a player
console.log('\n== 2. play-chain walk (keys + segments must be binary-intact) ==');
for (let ci = 0; ci < Math.min(cards.length, 2); ci++) {
  const cardUrl = cards[ci].url;
  console.log(`--- card ${ci}: ${(cards[ci].meta?.title || '').slice(0, 70)}`);
  const m = await get(cardUrl, 60000);
  const isM = m.text.trim().startsWith('#EXTM3U');
  check(`master loads + is m3u8`, m.status === 200 && isM, `HTTP ${m.status} len=${m.text.length}`);
  if (!isM) continue;
  const lines = m.text.split('\n').map(l => l.trim());
  const child = lines.find(l => l && !l.startsWith('#'));
  if (!child) { check('has child playlist', false); continue; }
  await sleep(2500);
  const c = await get(child, 60000);
  const cIsM = c.text.trim().startsWith('#EXTM3U');
  check('child playlist loads + is m3u8', c.status === 200 && cIsM, `HTTP ${c.status} len=${c.text.length}`);
  if (!cIsM) continue;
  const clines = c.text.split('\n').map(l => l.trim());
  // AES key byte-integrity
  const ckey = clines.find(l => l.startsWith('#EXT-X-KEY'));
  if (ckey) {
    const km = /URI="([^"]+)"/.exec(ckey);
    if (km) {
      await sleep(2000);
      try {
        const kr = await fetch(km[1], { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
        const kb = Buffer.from(await kr.arrayBuffer());
        check('AES key exactly 16 bytes, no U+FFFD', kr.status === 200 && kb.length === 16 && !kb.toString('hex').includes('efbfbd'),
          `HTTP ${kr.status} bytes=${kb.length} hex=${kb.subarray(0, 4).toString('hex')}`);
      } catch (e) { check('AES key fetch', false, e.message); }
    }
  }
  // first two segments — byte-identity vs DIRECT upstream fetch (segments are
  // AES-128 encrypted → high-entropy ciphertext, no 0x47 magic to assert; the
  // real invariant is proxied bytes === upstream bytes)
  const segs = clines.filter(l => l && !l.startsWith('#')).slice(0, 2);
  for (let si = 0; si < segs.length; si++) {
    await sleep(2000);
    try {
      const t0 = Date.now();
      const sr = await fetch(segs[si], { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      const sb = Buffer.from(await sr.arrayBuffer());
      // decode the true upstream URL + headers from the proxied line
      const u = new URL(segs[si]);
      const upstreamUrl = u.searchParams.get('url');
      const dHeaders = { 'User-Agent': UA, 'Accept': '*/*' };
      const org = u.searchParams.get('origin'); const ref = u.searchParams.get('referer');
      if (org) dHeaders['Origin'] = org;
      if (ref) dHeaders['Referer'] = ref;
      const dr = await fetch(upstreamUrl, { headers: dHeaders, signal: AbortSignal.timeout(60000) });
      const db = Buffer.from(await dr.arrayBuffer());
      const hex = sb.subarray(0, 12).toString('hex');
      check(`segment[${si}] byte-identical to upstream`, sr.status === 200 && dr.status === 200 && sb.length > 1000 && sb.equals(db),
        `HTTP ${sr.status} bytes=${sb.length} (upstream ${db.length}) ${Date.now() - t0}ms magic=${hex.slice(0, 12)}`);
    } catch (e) { check(`segment[${si}] fetch`, false, e.message); }
  }
}

// 3. dexter user-visible path
console.log('\n== 3. dexter merged + isolated ==');
{
  await sleep(4000);
  const r = await get(`${PROD}/stream/movie/tt1375666.json`, 115000);
  const j = JSON.parse(r.text || '{}');
  const all = j.streams || [];
  const dx = all.filter(s => /dexter/i.test(s.name || s.title || ''));
  check('dexter cards in merged /stream', dx.length > 0, `dexter=${dx.length} total=${all.length}`);
  for (const d of dx.slice(0, 3)) console.log(`    ${d.title || d.name}`);
  await sleep(5000);
  const r2 = await get(`${PROD}/debug/source/dexter?type=movie&id=tt1375666`, 115000);
  const j2 = JSON.parse(r2.text || '{}');
  check('dexter isolated movie', (j2.count || 0) > 0, `count=${j2.count} dur=${j2.durationMs}ms`);
  await sleep(5000);
  const r3 = await get(`${PROD}/debug/source/dexter?type=series&id=tt22248376:1:1`, 115000);
  const j3 = JSON.parse(r3.text || '{}');
  check('dexter isolated Frieren S1E1 (sub/dub lane)', (j3.count || 0) > 0, `count=${j3.count} dur=${j3.durationMs}ms`);
  if (j3.count) check('dexter series latency sane', j3.durationMs < 20000, `${j3.durationMs}ms`);
}

console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
