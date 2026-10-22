// Task 248 — final prod pass: TV probe until a window opens, then merged +
// playprobe ride the warm cache (same tmdb: id form as the isolated probe).
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log(`PASS ${label}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const jget = async (u, t = 90000) => (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

// A. TV isolated — retry until the window opens (max 7 × 75s)
let dbgTv = null;
for (let i = 1; i <= 7; i++) {
  dbgTv = await jget(`${BASE}/debug/source/vidy?type=series&id=tmdb:1396:1:1`);
  if ((dbgTv.count || 0) >= 3) break;
  console.log(`  (window wait ${i}/7 — count=${dbgTv.count})`);
  await sleep(75000);
}
ok((dbgTv?.count || 0) >= 3, 'isolated Breaking Bad S1E1 >= 3 cards', `count=${dbgTv?.count} dur=${dbgTv?.durationMs}ms`);
ok((dbgTv?.results || []).some(s => s.meta?.height === 2160), 'TV 4K card present');

// B. Merged for the SAME tmdb id — rides the warm cache
const st = await jget(`${BASE}/stream/movie/tmdb:27205.json`);
const all = st.streams || [];
const vidyCards = all.filter(s => /\bVidy\b/.test(String(s.name || '') + String(s.title || '')) || /zenoak|paleoak|barbaraadamse463/i.test(String(s.url || '')));
ok(vidyCards.length >= 3, 'merged stream has vidy cards', `total=${all.length} vidy=${vidyCards.length}`);
const vidyProxy = vidyCards.filter(s => String(s.url || '').includes('/proxy?'));
ok(vidyProxy.length === vidyCards.length && vidyProxy.length > 0, 'all vidy merged cards /proxy-wrapped', `${vidyProxy.length}/${vidyCards.length}`);
ok(vidyCards.some(s => /2160|4K/i.test(String(s.description || '') + String(s.title || ''))), 'merged vidy 4K card present');

// C. Playprobe + subtitle
const pick = vidyProxy[0]?.url || vidyCards[0]?.url;
if (pick) {
  const r = await fetch(pick, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(45000) });
  const body = await r.text();
  ok(r.status === 200 && body.startsWith('#EXTM3U'), 'prod playprobe #EXTM3U', `status=${r.status} bytes=${body.length}`);
  ok(body.includes('/proxy?'), 'segments rewritten through /proxy');
  const subs = vidyProxy[0]?.subtitles || [];
  if (subs.length) {
    const sr = await fetch(subs[0].url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
    const sb = await sr.text();
    ok(sr.status === 200 && !sb.trim().startsWith('<'), 'prod subtitle fetches clean', `status=${sr.status} bytes=${sb.length} head=${sb.slice(0, 10)}`);
  } else console.log('SKIP subtitle — picked card has no tracks');
} else ok(false, 'no card to playprobe');

// D. Honest-failure asserts (fixed shapes)
const junk = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:notanumber`).catch(() => null);
ok(!!(junk?.error || junk?.err), 'junk tmdb id → explicit error', String(junk?.error || junk?.err || '').slice(0, 60));
const badType = await jget(`${BASE}/debug/source/vidy?type=bananas&id=tmdb:27205`).catch(() => null);
ok(badType && !badType.error && (badType.count === undefined || badType.count === 0), 'malformed type → honest skip (no crash)');

console.log(`\n=== FINAL PROD PASS: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
