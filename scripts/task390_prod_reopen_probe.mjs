// Task 390 probe #4 — the RE-OPEN class: same title, 5s budget, hit N times.
// H1 fresh (cold), H2 +12s (tail still grinding — the queue window),
// H3 +45s (tail mostly done), H4 +45s again (fully warm). The user's real
// re-open shapes. Verdict per hit: wall + streams.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const ORIGIN = { 'Content-Type': 'application/json', Origin: BASE };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sec = (s) => `${(s / 1000).toFixed(1)}s`;
const wall = async (url) => {
  const t0 = Date.now();
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  let body = null;
  try { body = await r.json(); } catch { /* empty */ }
  return { ms: Date.now() - t0, status: r.status, body };
};

const PW = `t390d-reopen-${Date.now().toString(36)}-Px!9`;
let uuid = null;
try {
  const mk = await (await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: ORIGIN, body: JSON.stringify({ config: { sync_id: 't390d', max_timeout: 5 }, password: PW }) })).json();
  uuid = mk?.userUUID || null;
  if (!uuid) throw new Error('no uuid');
  const url = `${BASE}/stremio/${uuid}/stream/movie/tt0102926.json`; // The Lion King — popular, many sources
  const hits = [['H1 cold', 0], ['H2 +12s', 12000], ['H3 +45s', 45000], ['H4 +45s', 45000]];
  for (const [name, wait] of hits) {
    if (wait) await sleep(wait);
    const r = await wall(url);
    console.log(`${name}: wall=${sec(r.ms)} http=${r.status} streams=${r.body?.streams?.length ?? 'n/a'}${r.status !== 200 ? ` body=${JSON.stringify(r.body).slice(0, 80)}` : ''}`);
  }
  console.log('VERDICT: see per-hit walls above');
} catch (e) {
  console.error('PROBE ERROR:', e.message);
} finally {
  if (uuid) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, { method: 'DELETE', headers: ORIGIN, body: JSON.stringify({ password: PW }) }).catch(() => {});
    console.log(`cleanup: delete-user http=${del?.status}`);
  }
}
