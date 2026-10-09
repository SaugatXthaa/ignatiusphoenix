// Task 224 — Gogo title-mapping edge cases (sequel slugs) + row-lineup capture.
// Runs each case through the REAL /debug/source/gogoanime route (console
// capture gives slug/prefix/rows evidence) and reports a matrix.
const BASE = process.env.BASE || 'http://127.0.0.1:7100';

const CASES = [
  { name: 'Frieren S1 (baseline)', id: 'tmdb:209867:1:1' },
  { name: 'Demon Slayer S1', id: 'tmdb:85937:1:1' },
  { name: 'Demon Slayer S2 (Mugen Train arc)', id: 'tmdb:85937:2:1' },
  { name: 'Demon Slayer S3 (Entertainment District arc)', id: 'tmdb:85937:3:1' },
  { name: 'Demon Slayer S4 (Swordsmith arc)', id: 'tmdb:85937:4:1' },
  { name: 'MHA S2 (2nd-season class)', id: 'tmdb:65930:2:1' },
  { name: 'MHA S6 (beyond marker table)', id: 'tmdb:65930:6:1' },
  { name: 'Attack on Titan S2', id: 'tmdb:1429:2:1' },
  { name: 'Attack on Titan S4 (Final Season)', id: 'tmdb:1429:4:1' },
  { name: 'Spy x Family S2', id: 'tmdb:120089:2:1' },
  { name: 'Jujutsu Kaisen S2', id: 'tmdb:95479:2:1' },
  { name: 'One Piece S1', id: 'tmdb:37854:1:1' },
  { name: 'One Piece S21 (absolute eps)', id: 'tmdb:37854:21:1095' },
  { name: 'MHA S8 (FINAL SEASON)', id: 'tmdb:65930:8:1' },
  { name: 'Frieren S2 (2nd-season class)', id: 'tmdb:209867:2:1' },
];

const pick = (re, logs) => { const l = logs.find((x) => re.test(x)); return l ? l : null; };

async function probe(c) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/debug/source/gogoanime?type=series&id=${encodeURIComponent(c.id)}?wait=3000`.replace('?wait', '&wait'), { signal: AbortSignal.timeout(90000) });
    const j = await r.json();
    const logs = j.logs || j.capturedLogs || [];
    const count = Array.isArray(j.results) ? j.results.length : (typeof j.count === 'number' ? j.count : null);
    return { name: c.name, id: c.id, ms: Date.now() - t0, count,
      noMatch: pick(/no series match/, logs),
      notAnime: pick(/not anime/, logs),
      cards: pick(/card\(s\) \(/, logs),
      rows: pick(/rows: /, logs),
      epPage: pick(/ep page /, logs),
      zero: pick(/→ 0 /, logs),
      firstTitle: Array.isArray(j.results) && j.results[0]?.title ? String(j.results[0].title).slice(0, 90) : null,
    };
  } catch (e) {
    return { name: c.name, id: c.id, ms: Date.now() - t0, error: e.message };
  }
}

const out = [];
for (let i = 0; i < CASES.length; i += 2) {
  const batch = CASES.slice(i, i + 2);
  const rs = await Promise.all(batch.map(probe));
  out.push(...rs);
  for (const r of rs) {
    console.log(`\n== ${r.name} [${r.id}] ${r.ms}ms count=${r.count ?? r.error ?? '?'}`);
    for (const k of ['notAnime', 'noMatch', 'cards', 'rows', 'epPage', 'zero', 'firstTitle']) {
      if (r[k]) console.log(`   ${k}: ${String(r[k]).slice(0, 200)}`);
    }
  }
}
const fs = await import('fs');
fs.writeFileSync(new URL('./task224_gogo_probe.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(`\nsaved scripts/task224_gogo_probe.json (${out.length} cases)`);
