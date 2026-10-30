// Task 316 — diagnose the series /subtitles path returning 0 tracks
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const cases = [
  { label: 'Frieren tt:1:1', type: 'series', id: 'tt20969532:1:1' },
  { label: 'Frieren tmdb:2:1', type: 'series', id: 'tmdb:209867:2:1' },
  { label: 'BreakingBad tt:1:1', type: 'series', id: 'tt0903747:1:1' },
  { label: 'Inception movie', type: 'movie', id: 'tt1375666' },
];
for (const c of cases) {
  const q = new URLSearchParams({ sub_langs_primary: 'en', sub_langs_secondary: 'es', sub_dual: 'on' });
  try {
    const r = await fetch(`${BASE}/subtitles/${c.type}/${encodeURIComponent(c.id)}.json?${q}`, { signal: AbortSignal.timeout(45000) });
    const dbg = r.headers.get('x-phoenix-subs-debug') || '(no header)';
    const j = await r.json().catch(() => ({ subtitles: [] }));
    console.log(`${c.label}: http=${r.status} subs=${(j.subtitles || []).length}\n  dbg=${dbg}`);
  } catch (e) { console.log(`${c.label}: ERR ${e.message}`); }
}
