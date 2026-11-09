// Task 503 — WHY are antarctica streams too few? Production per-title census.
// Owner: "why the streams are too less from the antartica source only".
// Observation-only: /debug/source/antarctica probes; the route returns
// {count, results[], logs[]} — logs carry the per-lane [antarctica] lines.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

const SLATE = [
  ['OnePiece S1E1 (seed)',      'series', 'tmdb:37854:1:1'],
  ['OnePiece S22E3 (seed)',     'series', 'tmdb:37854:22:3'],
  ['HOTD S03E01 (library)',     'series', 'tt11198330:3:1'],
  ['IronMan (imdb)',            'movie',  'tt0371746'],
  ['IronMan (tmdb)',            'movie',  'tmdb:1726'],
  ['Inception',                 'movie',  'tt1375666'],
  ['GoT S01E01',                'series', 'tt0944947:1:1'],
  ['DarkKnight',                'movie',  'tt0468569'],
  ['Interstellar',              'movie',  'tt0816692'],
  ['SoloLeveling S1E1 (tt..462)','series', 'tt21298462:1:1'],
  ['SoloLeveling S1E1 (tt..362)','series', 'tt21298362:1:1'],
  ['Frieren S01E01',            'series', 'tt18704165:1:1'],
  ['JJK S01E01',                'series', 'tt12343534:1:1'],
  ['BreakingBad S01E01',        'series', 'tt0903747:1:1'],
];

function laneOf(card) {
  const d = String(card?.meta?.description || '');
  if (d.includes('One Pace recut')) return 'seed';
  if (d.includes('live shared-directory search')) return 'live-dir';
  if (d.includes('remote index')) return 'remote-json';
  if (d.includes('R2 mirror')) return 'r2';
  if (d.includes('curated list')) return 'env-list';
  if (d.includes('own index') || d.includes('self-grown')) return 'self-index';
  return 'other';
}

async function probe(type, id) {
  const url = `${BASE}/debug/source/antarctica?type=${type}&id=${encodeURIComponent(id)}&wait=15000`;
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    const j = await res.json().catch(() => null);
    return { j, ms: Date.now() - t0 };
  } catch (e) {
    return { j: { error: String(e?.message || e).slice(0, 80) }, ms: Date.now() - t0 };
  }
}

let total = 0;
for (const [label, type, id] of SLATE) {
  const { j, ms } = await probe(type, id);
  const count = j?.count ?? 0;
  total += count;
  const logs = (j?.logs || []).filter((l) => l.includes('[antarctica]'));
  const lanes = {};
  for (const r of (j?.results || [])) lanes[laneOf(r)] = (lanes[laneOf(r)] || 0) + 1;
  console.log(`\n== ${label} [${id}] → ${count} cards, ${ms}ms${j?.error ? ' ERROR: ' + j.error : ''}`);
  if (Object.keys(lanes).length) console.log(`   lanes(5 shown): ${JSON.stringify(lanes)}`);
  for (const l of logs.slice(0, 6)) console.log(`   log: ${l.replace(/^\[antarctica\]\s*/, '').slice(0, 140)}`);
  for (const r of (j?.results || []).slice(0, 2)) {
    const m = r.meta || {};
    console.log(`   card: ${(m.title || '').slice(0, 60)} | ${(m.description || '').slice(0, 70)}`);
  }
}
console.log(`\nTOTAL across ${SLATE.length} isolated probes: ${total} cards`);
