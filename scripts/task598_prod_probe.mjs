// Task 598 — production side-channel probe for the owner's source report.
// Hits /debug/source on the REAL production deploy (Render egress) for every
// named source with class-fitting titles, captures count + verdict logs.
// Observation-only: changes nothing.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const T = {
  movie: { id: 'tmdb:1726', type: 'movie' },        // Iron Man
  series: { id: 'tmdb:1396:1:1', type: 'series' },  // Breaking Bad S1E1
  anime: { id: 'tmdb:209867:1:1', type: 'series' }, // Frieren S1E1
};
const PROBES = [
  { id: 'anisnatch',      t: T.anime },
  { id: 'animesdigital',  t: T.anime },
  { id: 'katdrama',       t: T.series },
  { id: 'katdrama-movie', src: 'katdrama', t: T.movie },
  { id: 'desiflix',       t: T.movie },
  { id: 'animecube',      t: T.anime },
  { id: 'playimdb',       t: T.movie },
  { id: 'rivestream',     t: T.series },
  { id: 'atlantic',       t: T.anime },
  { id: 'atlantic-movie', src: 'atlantic', t: T.movie },
  // the up-with-0 rows — measure whether they really deliver right now
  { id: 'onetouchtv',     t: T.series },
  { id: 'animesuge',      t: T.anime },
  { id: 'animotvslash',   t: T.series },
  { id: 'tenies',         t: T.series },
  { id: 'asiantv',        t: T.series },
  { id: 'vidbolt',        t: T.movie },
];

async function probe(entry) {
  const id = entry.src || entry.id;
  const q = new URLSearchParams({ type: entry.t.type, id: entry.t.id, wait: '28000' });
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/debug/source/${id}?${q}`, { signal: AbortSignal.timeout(75000) });
    const j = await res.json().catch(async () => ({ parseError: true, text: (await res.text()).slice(0, 300) }));
    const cards = Array.isArray(j.results) ? j.results : [];
    const logs = Array.isArray(j.logs) ? j.logs : [];
    const key = logs.filter(l => /playable stream|cards?|error|ERR|failed|dropped|deadline|blocked|403|402|429|challenge|pageDead|no results|no live|placeholder|timeout|census|epRef|episodeRef/i.test(l)).slice(-7);
    console.log(`\n### ${entry.id} [${entry.t.type}] → count=${j.count ?? cards.length} in ${Math.round((Date.now() - t0) / 1000)}s`);
    for (const c of cards.slice(0, 3)) console.log(`   card: ${String(c.meta?.title || c.meta?.name || '').slice(0, 66)} | ${String(c.url || '').slice(0, 84)}`);
    for (const l of key) console.log(`   log: ${l.slice(0, 170)}`);
  } catch (e) {
    console.log(`\n### ${entry.id} [${entry.t.type}] → PROBE FAIL ${Math.round((Date.now() - t0) / 1000)}s: ${e.message}`);
  }
}

const CONC = 4;
for (let i = 0; i < PROBES.length; i += CONC) {
  await Promise.all(PROBES.slice(i, i + CONC).map(probe));
}
console.log('\nDONE');
