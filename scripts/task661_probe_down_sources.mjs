// Task 661 — down-source liveness audit (observation-only; no code changes).
// Owner: "Do check and fix all the down sources, check if the domain is
// changed or upstreams is changed then fix it."
// Method: every /api/status down source gets a REAL /debug/source round on
// its own delivery-proven titles (the same doctrine as the monitor pools:
// never call a source dead on a title it structurally cannot carry).
// Verdicts: DELIVERS (n>0) | EMPTY-0 (n=0, fast) | TIMEOUT (n=0, wall).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const WAIT = 15000;
const GAP_MS = 6000; // Task 661: post-CF-429 pacing — never burst the edge again
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);

const SOURCES = [
  // general aggregators / movie sources
  { id: 'animo', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'peckle', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'aether', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'videasy', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'imdbplay', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'vivarium', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'rogmovies', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'bingebang', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'vidbolt', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'allwish', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'atlantic', probes: [T('series', 'tt0944947:1:1', 'GOT S1E1'), T('movie', 'tt1375666', 'Inception')] },
  { id: 'vidora', probes: [T('series', 'tt0944947:1:1', 'GOT S1E1'), T('movie', 'tt1375666', 'Inception')] },
  { id: 'cinesrc', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  { id: 'movies4u', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
  // indian
  { id: 'bollyflix', probes: [T('movie', 'tt8178634', 'RRR'), T('movie', 'tt1375666', 'Inception')] },
  // anime
  { id: 'anichan', probes: [T('series', 'tmdb:209867:1:1', 'Frieren S1E1'), T('series', 'tmdb:127532:1:1', 'Solo Leveling S1E1')] },
  { id: 'animecube', probes: [T('series', 'tmdb:101172:1:1', 'Swallowed Star S1E1'), T('series', 'tmdb:229192:1:1', 'Demon Hunter S1E1')] },
  // asian
  { id: 'asiantv', probes: [T('series', 'tmdb:93405:1:1', 'Squid Game S1E1'), T('series', 'tmdb:154825:1:1', 'Business Proposal S1E1')] },
  { id: 'mkvdrama', probes: [T('series', 'tmdb:93405:1:1', 'Squid Game S1E1'), T('series', 'tmdb:154825:1:1', 'Business Proposal S1E1')] },
  // aggregator with big catalog
  { id: 'cinecat', probes: [T('movie', 'tt1375666', 'Inception'), T('series', 'tt0944947:1:1', 'GOT S1E1')] },
];

function T(type, id, label) { return { type, id, label }; }

const out = [];
for (const s of SOURCES) {
  if (ONLY.length && !ONLY.includes(s.id)) continue;
  for (const p of s.probes) {
    const t0 = Date.now();
    let n = null, logs = [], err = '', http = null;
    try {
      const r = await fetch(`${BASE}/debug/source/${s.id}?type=${p.type}&id=${encodeURIComponent(p.id)}&wait=${WAIT}`, { signal: AbortSignal.timeout(WAIT + 45000) });
      http = r.status;
      const j = await r.json().catch(() => null);
      if (j) { n = j.count ?? null; logs = j.logs || []; }
      else err = `HTTP ${r.status}`;
    } catch (e) { err = String(e?.message || e).slice(0, 80); }
    const ms = Date.now() - t0;
    const instant = ms < 3000;
    const verdict = n > 0 ? 'DELIVERS' : (instant ? `INSTANT-${http || err}` : (ms > (WAIT + 25000) ? 'TIMEOUT' : 'EMPTY-0'));
    const sig = logs.filter(l => /403|404|429|500|timeout|ETIMEDOUT|ENOTFOUND|ECONNRESET|Challenge|blocked|Forbidden|not found|Cannot/i.test(l)).slice(0, 4);
    out.push({ id: s.id, label: p.label, n, ms, verdict, sig });
    console.log(`${s.id.padEnd(12)} ${p.label.padEnd(22)} n=${String(n).padEnd(4)} ${(ms / 1000).toFixed(1)}s ${verdict}${sig.length ? ' | ' + sig[0].slice(0, 110) : ''}`);
    await new Promise(r => setTimeout(r, GAP_MS));
  }
}
console.log('\n=== SUMMARY ===');
const byId = {};
for (const r of out) { (byId[r.id] ||= []).push(r); }
for (const [id, rs] of Object.entries(byId)) {
  const best = Math.max(...rs.map(r => r.n ?? 0));
  console.log(id.padEnd(12), best > 0 ? `DELIVERS (max ${best})` : 'DEAD-ON-ALL-PROBES', rs.map(r => `${r.label}:${r.n}`).join(' '));
}
