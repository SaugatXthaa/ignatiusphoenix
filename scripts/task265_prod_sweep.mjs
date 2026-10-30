// Task 265 — full 73-source prod sweep for the definitive non-working list.
// Probe shapes follow the documented id-shape footgun table (memory §63/65/66):
//   katdrama   → episode engine: Squid Game tt10919420:1:1 (Inception = false zero)
//   rogmovies  → Bollywood: Dhamaal 4 tmdb:1303331 (Inception = wrong-title artifact)
//   Anime-tag  → Frieren tmdb:209867:1:1, round-2 rescue: One Piece tmdb:37854:1:1
//   default    → Inception tt1375666 (movie)
// Zeros get ONE rescue round (transient-weather class: hindmoviez/playimdb/vidy).
// Output: scripts/task265_sweep_results.json + stdout matrix.

const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const MOVIE = 'tt1375666';
const FRIEREN = 'tmdb:209867:1:1';
const ONEPIECE = 'tmdb:37854:1:1';
const SQUID = 'tt10919420:1:1';

const SPECIAL = {
  katdrama: { id: SQUID, label: 'Squid Game S1E1 (episode engine)' },
  rogmovies: { id: 'tmdb:1303331', label: 'Dhamaal 4 (Bollywood)' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probe(src, type, id) {
  const url = `${PROD}/debug/source/${src}?type=${type}&id=${encodeURIComponent(id)}`;
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(42000) });
    const j = await r.json();
    return { count: typeof j.count === 'number' ? j.count : (typeof j.totalStreams === 'number' ? j.totalStreams : -1), ms: Date.now() - t0, error: j.error || null, logs: (j.logs || []).slice(-2) };
  } catch (e) {
    return { count: -1, ms: Date.now() - t0, error: e?.message || String(e), logs: [] };
  }
}

async function main() {
  const limitArg = parseInt(process.argv[2], 10);
  const fs = await import('fs');
  const outPath = new URL('./task265_sweep_results.json', import.meta.url);
  let rows = [];
  if (fs.existsSync(outPath)) { try { rows = JSON.parse(fs.readFileSync(outPath, 'utf8')).rows || []; } catch {} }
  const done = new Set(rows.map((r) => r.id));
  const srcs = await (await fetch(`${PROD}/sources.json`, { signal: AbortSignal.timeout(20000) })).json();
  const ids = srcs.map((s) => s.id || s.key).filter((id) => !done.has(id));
  if (Number.isFinite(limitArg)) ids.splice(limitArg);
  console.log(`registry total: ${srcs.length}; already done: ${done.size}; this run: ${ids.length}`);
  for (const id of ids) {
    const tags = (srcs.find((s) => (s.id || s.key) === id) || {}).tags || [];
    const isAnime = tags.some((t) => /anime/i.test(t));
    const spec = SPECIAL[id] || (isAnime ? { id: FRIEREN, label: 'Frieren S2E1 (anime)' } : { id: MOVIE, label: 'Inception (movie)' });
    const type = spec.id.includes(':') && spec.id.split(':').length >= 4 ? 'series' : (spec.id.startsWith('tt') && /:\d+:\d+$/.test(spec.id) ? 'series' : (isAnime || SPECIAL[id] ? (spec.id.includes(':s') || /:\d+:\d+$/.test(spec.id) ? 'series' : 'movie') : 'movie'));
    // explicit: anime/katdrama probes are series-shaped ids (tmdb:...:s:e or tt:s:e)
    const isSeries = /:\d+:\d+$/.test(spec.id);
    const p1 = await probe(id, isSeries ? 'series' : 'movie', spec.id);
    let row = { id, tags, probe: spec.label, probeId: spec.id, r1: p1, verdict: null };
    if (p1.count > 0) {
      row.verdict = 'UP';
    } else {
      await sleep(1200);
      const rescueId = isAnime && !SPECIAL[id] ? ONEPIECE : spec.id;
      const rescueLabel = rescueId === spec.id ? spec.label : 'One Piece S1E1 (anime rescue)';
      const p2 = await probe(id, isSeries || (isAnime && !SPECIAL[id]) ? 'series' : 'movie', rescueId);
      row.r2 = { ...p2, probe: rescueLabel };
      row.verdict = p2.count > 0 ? 'UP(round2)' : (p2.count === 0 ? 'ZERO' : 'ERROR');
    }
    rows.push(row);
    fs.writeFileSync(outPath, JSON.stringify({ at: new Date().toISOString(), prod: PROD, rows }, null, 2));
    const c1 = row.r1.count, c2 = row.r2 ? `→ ${row.r2.count}` : '';
    console.log(`${row.verdict.padEnd(11)} ${id.padEnd(16)} ${String(c1).padStart(3)} ${c2}  (${row.r1.ms}ms) ${row.r1.error || ''}`.slice(0, 150));
    await sleep(700);
  }
  const up = rows.filter((r) => r.verdict.startsWith('UP')).length;
  const zero = rows.filter((r) => r.verdict === 'ZERO').map((r) => r.id);
  const err = rows.filter((r) => r.verdict === 'ERROR').map((r) => `${r.id}(${r.r2?.error || r.r1.error})`);
  console.log(`\n=== RUN DONE (cumulative ${rows.length} rows): ${up} delivered; ZERO: ${zero.join(', ') || 'none'}; ERROR: ${err.join(', ') || 'none'}`);
}
main();
