#!/usr/bin/env node
// Task 262 — anipm absolute-episode spot-check on prod @1.9.8+ (post Task 261 fix).
// Long-running shows where ani.pm hosts ONE flat entry but TMDB splits seasons:
//   Detective Conan  tmdb:30983  — TMDB single S1 (1217 eps) vs ani.pm flat epCount 1216 (sub 1216 / dub 190)
//   Naruto           tmdb:46260  — TMDB 5 seasons (52+52+54+62=220) vs ani.pm flat 220 (sub/dub 220)
//   Naruto Shippuden tmdb:31910  — TMDB 20 seasons (Σ=500) vs ani.pm flat 500 (sub/dub 500)
// Expected absolute mapping: S{s}E{e} → Σ(episode_count S1..s-1) + e
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const q = encodeURIComponent;

async function probe(src, type, id, timeoutMs = 120000) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/${src}?type=${type}&id=${q(id)}`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    const results = j.results || [];
    const count = typeof j.count === 'number' ? j.count : results.length;
    return { count, ms: Date.now() - t0, results, error: j.error || null, logs: (j.logs || []).slice(-3) };
  } catch (e) {
    return { count: -1, ms: Date.now() - t0, results: [], error: String(e.message || e).slice(0, 70), logs: [] };
  }
}

function classify(results) {
  const tags = { sub: 0, dub: 0, hard: 0, other: 0 };
  let m3u8 = 0, mp4 = 0;
  for (const r of results) {
    const hay = `${r.title || ''} ${r.name || ''} ${(r.meta && (r.meta.serverName || r.meta.title || r.meta.audioLabel)) || ''}`.toLowerCase();
    if (/\bdub\b|english/.test(hay)) tags.dub++;
    else if (/hard/.test(hay)) tags.hard++;
    else if (/sub|japanese|vost/.test(hay)) tags.sub++;
    else tags.other++;
    const u = r.url || '';
    if (u.includes('.m3u8')) m3u8++;
    else if (u.includes('.mp4')) mp4++;
  }
  return { tags, m3u8, mp4 };
}

// [label, id, expectation]
const CASES = [
  ['Conan S1E1 (sanity)', 'tmdb:30983:1:1', 'sub(+dub, ep1<190)'],
  ['Conan S1E150 (dub range)', 'tmdb:30983:1:150', 'sub+dub (dub≤190)'],
  ['Conan S1E500 (mid, sub-only range)', 'tmdb:30983:1:500', 'sub, dub likely absent'],
  ['Conan S1E1216 (ani.pm boundary)', 'tmdb:30983:1:1216', 'sub (dub=190 max)'],
  ['Conan S1E1217 (one past upstream)', 'tmdb:30983:1:1217', 'honest zero expected'],
  ['Conan IMDb tt0242376:1:500 (shape sanity)', 'tt0242376:1:500', 'same as tmdb:1:500'],
  ['Naruto S1E1 (sanity)', 'tmdb:46260:1:1', 'sub+dub (220/220)'],
  ['Naruto S2E1 → abs 53 (NEW path)', 'tmdb:46260:2:1', 'sub+dub'],
  ['Naruto S4E62 → abs 220 finale', 'tmdb:46260:4:62', 'sub+dub (dub=220)'],
  ['Shippuden S1E1 (sanity)', 'tmdb:31910:1:1', 'sub+dub (500/500)'],
  ['Shippuden S2E1 → abs 33 (NEW path)', 'tmdb:31910:2:1', 'sub+dub'],
  ['Shippuden S20E87 → abs 500 finale', 'tmdb:31910:20:87', 'sub+dub (dub=500)'],
  ['One Piece S1E1 (regression)', 'tt0388629:1:1', 'sub+dub+hard (Task 261)'],
];

console.log(`== Task 262 anipm absolute-episode spot-check — ${BASE} ==\n`);
const rows = [];
for (const [label, id, expect] of CASES) {
  const r = await probe('anipm', 'series', id);
  const { tags, m3u8, mp4 } = classify(r.results);
  const sample = r.results[0] ? `${r.results[0].title || r.results[0].name}`.slice(0, 60) : (r.error || (r.logs[r.logs.length - 1] || '').slice(0, 70));
  const ok = r.count > 0 ? '✓' : (r.count === 0 ? '·' : '✗');
  console.log(`${ok} ${label.padEnd(40)} ${String(r.count).padStart(2)} cards @${String(r.ms).padStart(6)}ms [sub=${tags.sub} dub=${tags.dub} hard=${tags.hard} oth=${tags.other} m3u8=${m3u8} mp4=${mp4}]`);
  console.log(`   expect: ${expect} | sample: ${sample}`);
  rows.push({ label, id, count: r.count, ms: r.ms, tags, m3u8, mp4, error: r.error, sample });
}

// summary
const pass = rows.filter((r) => r.count > 0).length;
console.log(`\n-- ${pass}/${rows.length} shapes delivered`);
console.log(JSON.stringify(rows, null, 1));
