// Task 320 — e2e cinecat round flap measurement: TV anime vs movie controls.
// Each probe hits the local server's /stream/series|movie path with cinecat
// debug enabled so the source-level round is isolated.
const BASE = process.argv[2] || 'http://127.0.0.1:7000';
const CASES = [
  { tag: 'MOVIE Inception', type: 'movie', id: 'tt1375666' },
  { tag: 'TV Breaking Bad S1E1', type: 'series', id: 'tt0903747:1:1' },
  { tag: 'TV Frieren S1E1 (anime)', type: 'series', id: 'tt22248376:1:1' },
  { tag: 'TV Frieren S1E28 (anime)', type: 'series', id: 'tt22248376:1:28' },
  { tag: 'TV One Piece S21E1 (anime)', type: 'series', id: 'tt0388629:21:1' },
  { tag: 'TV One Piece S21E2 (anime, 2nd ep)', type: 'series', id: 'tt0388629:21:2' },
];
const ROUNDS = Number(process.argv[3] || 2);
const results = {};
for (const c of CASES) results[c.tag] = [];
for (let r = 1; r <= ROUNDS; r++) {
  for (const c of CASES) {
    const [imdb, s, e] = c.id.split(':');
    const path = c.type === 'series' ? `/stream/series/${imdb}:${s}:${e}.json` : `/stream/movie/${imdb}.json`;
    const t0 = Date.now();
    let n = -1, cine = -1, fem = 0, tokyo = 0;
    try {
      const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(90000) });
      const j = await res.json().catch(() => null);
      const streams = j?.streams || [];
      n = streams.length;
      cine = streams.filter(x => /cinecat/i.test(x.name || '') || /cinecat/i.test(x.title || '') || (x.url || '').includes('cinecat')).length;
      fem = streams.filter(x => /\[FEB\]/.test(x.title || '')).length;
      tokyo = streams.filter(x => /tokyo|kyoto/i.test(x.title || '')).length;
    } catch (err) { n = -2; }
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    results[c.tag].push(`r${r}: ${n} cards (${dt}s) FEB=${fem} tokyo=${tokyo}`);
    console.log(`r${r} ${c.tag}: ${n} cards (${dt}s) FEB=${fem} tokyo=${tokyo}`);
  }
}
console.log('\n=== FLAP SUMMARY (cards per round) ===');
for (const [tag, rows] of Object.entries(results)) console.log(`${tag}: ${rows.join(' | ')}`);
