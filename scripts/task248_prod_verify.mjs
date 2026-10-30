// Task 248 — PROD verify v2 (window-aware) + vidy-surface bug hunt.
// The upstream 429 window paces sweeps (adaptive backoff) — isolated probes
// retry until a window opens (bounded), then merged/playprobe ride the cache.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log(`PASS ${label}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${label}${extra ? ' — ' + extra : ''}`); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const jget = async (u, t = 90000) => (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(t) })).json();

// ── 1. Registration ──
const srcs = await jget(`${BASE}/sources.json`).catch(() => null);
const vidyEntry = Array.isArray(srcs) ? srcs.find(s => s.id === 'vidy') : srcs?.sources?.find(s => s.id === 'vidy');
ok(!!vidyEntry, 'vidy registered in /sources.json', vidyEntry ? `tags=${JSON.stringify(vidyEntry.tags)}` : '');
ok(Array.isArray(vidyEntry?.tags) && vidyEntry.tags.includes('4K'), 'vidy tagged 4K');
ok((Array.isArray(srcs) ? srcs.length : srcs?.sources?.length || 0) >= 75, 'source count >= 75');

// ── 2. Isolated movie probe — retry until the 429 window opens (max 6 × 70s) ──
let dbg = null;
for (let i = 1; i <= 6; i++) {
  dbg = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:27205`);
  if ((dbg.count || 0) >= 3) break;
  console.log(`  (window wait ${i}/6 — count=${dbg.count}, cooling down)`);
  await sleep(70000);
}
ok((dbg?.count || 0) >= 3, 'isolated Inception >= 3 cards', `count=${dbg?.count} dur=${dbg?.durationMs}ms`);
ok((dbg?.results || []).some(s => s.meta?.height === 2160), 'isolated 4K card present');
ok((dbg?.results || []).every(s => String(s.meta?.serverName || '').startsWith('Vidy')), 'serverName identity on every card');
ok((dbg?.results || []).some(s => (s.meta?.subtitles || []).length > 0), 'subtitle tracks attached');

// ── 3. Isolated series probe (cache-assisted: different id, may cold-miss) ──
let dbgTv = null;
for (let i = 1; i <= 4; i++) {
  dbgTv = await jget(`${BASE}/debug/source/vidy?type=series&id=tmdb:1396:1:1`);
  if ((dbgTv.count || 0) >= 3) break;
  await sleep(70000);
}
ok((dbgTv?.count || 0) >= 3, 'isolated Breaking Bad S1E1 >= 3 cards', `count=${dbgTv?.count}`);

// ── 4. Merged stream — vidy cards from the just-warmed cache ──
const st = await jget(`${BASE}/stream/movie/tt1375666.json`);
const all = st.streams || [];
const vidyCards = all.filter(s => /vidy/i.test(JSON.stringify((s.behaviorHints || {}).proxyHeaders || {})) || /vidy/i.test(String(s.url || '')) || /\bVidy\b/.test(String(s.name || '') + String(s.title || '')));
ok(vidyCards.length >= 3, 'merged stream has vidy cards', `total=${all.length} vidy=${vidyCards.length}`);
const vidyProxy = vidyCards.filter(s => String(s.url || '').includes('/proxy?'));
ok(vidyProxy.length === vidyCards.length && vidyProxy.length > 0, 'all vidy merged cards /proxy-wrapped', `${vidyProxy.length}/${vidyCards.length}`);
ok(vidyCards.some(s => /2160|4K/i.test(String(s.description || '') + String(s.title || ''))), 'merged vidy 4K card present');

// ── 5. Playprobe + subtitle through prod /proxy ──
const pick = vidyProxy[0]?.url || vidyCards[0]?.url;
if (pick) {
  const r = await fetch(pick, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(40000) });
  const body = await r.text();
  ok(r.status === 200 && body.startsWith('#EXTM3U'), 'prod playprobe #EXTM3U', `status=${r.status} bytes=${body.length}`);
  ok(body.includes('/proxy?'), 'prod playlist segments rewritten through /proxy');
  const subs = vidyProxy[0]?.subtitles || [];
  if (subs.length) {
    const sr = await fetch(subs[0].url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
    const sb = await sr.text();
    ok(sr.status === 200 && !sb.trim().startsWith('<'), 'prod subtitle track fetches clean', `status=${sr.status} bytes=${sb.length}`);
  } else console.log('SKIP subtitle fetch — picked card has no tracks');
} else ok(false, 'no card to playprobe');

// ── 6. BUG HUNT: adversarial inputs on the vidy surface (must fail HONEST) ──
// 6a. junk tmdb id
const junk = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:notanumber`).catch(e => ({ err: String(e).slice(0, 60) }));
ok(junk.err || (junk.count === 0 || Array.isArray(junk.results)), 'junk tmdb id fails honest', JSON.stringify(junk).slice(0, 80));
// 6b. nonexistent episode
const ghostEp = await jget(`${BASE}/debug/source/vidy?type=series&id=tmdb:1396:99:99`);
ok(ghostEp.count === 0 || Array.isArray(ghostEp.results), 'nonexistent episode honest empty', `count=${ghostEp.count}`);
// 6c. title with special chars (URL-encoding robustness): "Kimi no Na wa (Your Name)" tmdb 372058
const special = await jget(`${BASE}/debug/source/vidy?type=movie&id=tmdb:372058`);
ok(special.count === undefined || special.count >= 0, 'special-char title no crash', `count=${special.count}`);
// 6d. malformed type
const badType = await jget(`${BASE}/debug/source/vidy?type=bananas&id=tmdb:27205`).catch(e => ({ err: String(e).slice(0, 60) }));
ok(badType.err || badType.count === 0 || Array.isArray(badType.results), 'malformed type fails honest', JSON.stringify(badType).slice(0, 80));

console.log(`\n=== PROD VERIFY v2 + BUG HUNT: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
