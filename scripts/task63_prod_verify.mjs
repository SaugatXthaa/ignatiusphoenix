// Task 63 production verify: fresh titles (never probed today) through the
// real Stremio tt-path + raflix vidstorm + acermovies + debug/subs artifact.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
async function j(url, ms = 70000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); return await r.json(); }
  finally { clearTimeout(t); }
}

console.log('=== FRESH-TT MERGED RESOLVES (never probed today) ===');
const t0 = Date.now();
const r1 = await j(`${BASE}/stream/series/tt1190634:1:1.json`); // The Boys S1E1
let s1 = Array.isArray(r1?.streams) ? r1.streams : [];
console.log(`The Boys S1E1 (tt1190634): cards=${s1.length} subbed=${s1.filter(x => x.subtitles?.length).length} @${Date.now() - t0}ms`);
const t1 = Date.now();
const r2 = await j(`${BASE}/stream/movie/tt15398476.json`); // Oppenheimer
let s2 = Array.isArray(r2?.streams) ? r2.streams : [];
console.log(`Oppenheimer (tt15398476): cards=${s2.length} subbed=${s2.filter(x => x.subtitles?.length).length} @${Date.now() - t1}ms`);

// round 2 (warm)
const t2 = Date.now();
const r1b = await j(`${BASE}/stream/series/tt1190634:1:1.json`);
const s1b = Array.isArray(r1b?.streams) ? r1b.streams : [];
console.log(`The Boys r2 (warm): cards=${s1b.length} subbed=${s1b.filter(x => x.subtitles?.length).length} @${Date.now() - t2}ms`);

console.log('\n=== RAFLIX VIDSTORM ===');
const rf = await j(`${BASE}/debug/source/raflix?type=movie&id=tmdb:27205`);
console.log(`raflix Inception: count=${rf.count} | ${(rf.logs || []).filter(l => /vidstorm/i.test(l)).join(' | ') || 'no vidstorm log'}`);
const vs1 = s2.filter(s => /vidstorm/i.test(s.name || s.title || ''));
console.log(`VidStorm cards in Oppenheimer merged: ${vs1.length}`);

console.log('\n=== ACERMOVIES ===');
const am = await j(`${BASE}/debug/source/acermovies?type=movie&id=tmdb:27205`);
console.log(`acermovies Inception: count=${am.count} @${am.durationMs}ms`);

console.log('\n=== DEBUG SUBS (tt artifact fixed?) ===');
const ds = await j(`${BASE}/debug/subs?type=series&id=tt0944947:1:1`);
console.log(`GoT tt: count=${ds.count} granite=${ds.byProvider?.granite} natsuki=${ds.byProvider?.natsuki} (was 0/0/0 before fix; tmdb gave 32)`);

console.log('\n=== STELLAR + ATLANTIC ===');
for (const sid of ['stellar', 'atlantic']) {
  const p = await j(`${BASE}/debug/source/${sid}?type=movie&id=tmdb:27205`);
  console.log(`${sid}: count=${p.count} @${p.durationMs}ms`);
}
