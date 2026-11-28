// Task 640 — production stream-count check AS A USER: first try vs second try.
// The owner order: "do stream count check in production as a user in first try
// and other try make sure to get more streams in first try also."
// Measures round 1 (the user's first try) vs round 2 (the refresh) for one
// movie, one series and one anime through the REAL user route
// /stremio/<uuid>/stream/<type>/<id>.json with the owner's stored config
// (API keys live in the DB-side config — never hardcoded here).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const UUID = process.env.PHOENIX_UUID; // passed by the runner, never in code
if (!UUID) { console.error('PHOENIX_UUID env required'); process.exit(1); }

const TARGETS = [
  { label: 'MOVIE STEPS (tt14413964)', type: 'movie', id: 'tt14413964' },
  { label: 'SERIES GoT S1E1 (tt0944947:1:1)', type: 'series', id: 'tt0944947:1:1' },
  { label: 'ANIME Frieren S1E1 (tmdb:209867:1:1)', type: 'series', id: 'tmdb:209867:1:1' },
];

const round = async (target, n) => {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(`${BASE}/stremio/${UUID}/stream/${target.type}/${encodeURIComponent(target.id)}.json`, { signal: ctrl.signal });
    const text = await res.text();
    const ms = Date.now() - t0;
    let body = null;
    try { body = JSON.parse(text); } catch { /* non-json */ }
    const streams = (body && Array.isArray(body.streams)) ? body.streams.length : -1;
    const srcs = (body && Array.isArray(body.streams))
      ? new Set(body.streams.map(s => (s.name || '').split(/\s|\u00a0/)[0])).size
      : -1;
    console.log(`R${n} ${target.label}: HTTP ${res.status} streams=${streams} distinctSources=${srcs} wall=${ms}ms`);
    return { streams, srcs, ms, status: res.status };
  } catch (e) {
    console.log(`R${n} ${target.label}: FAILED ${e.name} ${e.message}`);
    return { streams: -1, srcs: -1, ms: -1, status: 0 };
  } finally { clearTimeout(timer); }
};

for (const t of TARGETS) {
  const r1 = await round(t, 1);
  await new Promise(r => setTimeout(r, 1500));
  const r2 = await round(t, 2);
  const delta = (r1.streams >= 0 && r2.streams >= 0) ? r2.streams - r1.streams : 'n/a';
  console.log(`SUMMARY ${t.label}: first=${r1.streams} second=${r2.streams} delta=${delta} firstWall=${r1.ms}ms secondWall=${r2.ms}ms`);
}
