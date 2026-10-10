// Task 248 — PROD verify: vidy registered, isolated, merged, playprobe, subs.
const BASE = 'https://ignatiusphoenix.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log(`PASS ${label}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); } };
const jget = async (u, t = 90000) => (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

// 1. Registration: /sources.json lists vidy with tags (route returns a BARE array)
const srcs = await jget(`${BASE}/sources.json`).catch(() => null);
const vidyEntry = Array.isArray(srcs) ? srcs.find(s => s.id === 'vidy') : srcs?.sources?.find(s => s.id === 'vidy');
ok(!!vidyEntry, 'vidy registered in /sources.json', vidyEntry ? `tags=${JSON.stringify(vidyEntry.tags)}` : '');
ok(Array.isArray(vidyEntry?.tags) && vidyEntry.tags.includes('4K'), 'vidy tagged 4K', vidyEntry ? vidyEntry.tags.join(',') : '');
const totalSources = Array.isArray(srcs) ? srcs.length : (srcs?.sources?.length || 0);
ok(totalSources >= 75, 'source count >= 75', String(totalSources));

// 2. Isolated probe (movie): Inception
const dbg = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:27205`);
ok((dbg.count || 0) >= 3, 'isolated Inception >= 3 cards', `count=${dbg.count} dur=${dbg.durationMs}ms`);
const dbg4k = (dbg.results || []).filter(s => s.meta?.height === 2160);
ok(dbg4k.length >= 1, 'isolated 4K card present', `${dbg4k.length} card(s) h=2160`);
const dbgProxied = (dbg.results || []).every(s => String(s.meta?.title || '').includes('Vidy') || s.meta?.serverName?.startsWith('Vidy'));
ok(dbgProxied, 'cards carry Vidy server identity');
const hasSubs = (dbg.results || []).some(s => (s.meta?.subtitles || []).length > 0);
ok(hasSubs, 'isolated cards carry subtitle tracks');

// 3. Isolated probe (series): Breaking Bad S1E1
const dbgTv = await jget(`${BASE}/debug/source/vidy?type=series&id=tmdb:1396:1:1`);
ok((dbgTv.count || 0) >= 3, 'isolated Breaking Bad S1E1 >= 3 cards', `count=${dbgTv.count}`);

// 4. Merged stream (movie): vidy cards present, all /proxy-wrapped
const st = await jget(`${BASE}/stream/movie/tt1375666.json`);
const all = st.streams || [];
const vidyCards = all.filter(s => /vidy/i.test(JSON.stringify(s.behaviorHints || {}).slice(0, 400)) || /Vidy/.test(String(s.title || '')));
ok(vidyCards.length >= 3, 'merged stream has vidy cards', `total=${all.length} vidy=${vidyCards.length}`);
const vidyProxy = vidyCards.filter(s => String(s.url || '').includes('/proxy?'));
ok(vidyProxy.length === vidyCards.length && vidyProxy.length > 0, 'all vidy merged cards /proxy-wrapped', `${vidyProxy.length}/${vidyCards.length}`);
const vidy4k = vidyCards.filter(s => /2160|4K/i.test(String(s.description || '') + String(s.title || '')));
ok(vidy4k.length >= 1, 'merged vidy 4K card present', `${vidy4k.length}`);

// 5. Playprobe one prod card (playlist must be #EXTM3U)
const pick = vidyProxy[0]?.url || vidyCards[0]?.url;
if (pick) {
  const r = await fetch(pick, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
  const body = await r.text();
  ok(r.status === 200 && body.startsWith('#EXTM3U'), 'prod playprobe #EXTM3U', `status=${r.status} bytes=${body.length}`);
  const rewritten = body.includes('/proxy?');
  ok(rewritten, 'prod playlist rewritten through /proxy', `firstSeg=${(body.split('\n').find(l => l && !l.startsWith('#')) || '').slice(0, 60)}`);
  // subtitle track from the card, if any
  const subs = vidyProxy[0]?.subtitles || [];
  if (subs.length) {
    const sr = await fetch(subs[0].url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
    const sb = await sr.text();
    ok(sr.status === 200 && (sb.startsWith('WEBVTT') || sb.trim().length > 0 && !sb.startsWith('<')), 'prod subtitle track fetches', `status=${sr.status} bytes=${sb.length} head=${sb.slice(0, 12).replace(/\n/g, ' ')}`);
  } else {
    console.log('SKIP prod subtitle fetch — no tracks on picked card');
  }
}

console.log(`\n=== PROD VERIFY: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
