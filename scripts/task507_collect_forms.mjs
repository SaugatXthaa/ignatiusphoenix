#!/usr/bin/env node
// Task 507 — Phase 1: collect RAW release forms from production for every
// releaseName-carrying source except the Task-506 anchor (fourkhdhubone,
// already measured end-to-end). Owner: "sweep the other 9 sources' release
// forms against the same canary battery."
// Roster (code-verified releaseName stamps): peckle, katdrama, imdbplay,
// playimdb, antarctica, bollyflix, aether, moviesdrivev2, moviesmod,
// hindmovie, persianstremio, cinecat  (+ anchor fourkhdhubone).
// Probe: GET /debug/source/{id}?type=&id=&wait=14000 — the Task-505
// instrument — raw per-card fields saved unshaped.
// Read-only: no code push, no config change.

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';

const sources = [
  'peckle', 'katdrama', 'imdbplay', 'playimdb', 'antarctica', 'bollyflix',
  'aether', 'moviesdrivev2', 'moviesmod', 'hindmovie', 'persianstremio', 'cinecat',
];

// Badge-rich slate: the classes where the canary battery's tokens live
// (2160p web-dl/remux, multi-track [Hindi X + English Y], network tags,
// B&W/PROPER/HYBRID/REPACK forms). Same ids Task 505/506 measured.
const slate = [
  { type: 'movie', tid: 'tmdb:872585', label: 'Oppenheimer' },
  { type: 'movie', tid: 'tmdb:438631', label: 'Dune' },
  { type: 'movie', tid: 'tmdb:414906', label: 'The Batman' },
  { type: 'movie', tid: 'tmdb:155', label: 'The Dark Knight' },
  { type: 'series', tid: 'tmdb:66732:1:1', label: 'Stranger Things S01E01' },
  { type: 'series', tid: 'tmdb:82856:1:1', label: 'Mandalorian S01E01' },
];

async function probe(source, s) {
  const t0 = Date.now();
  try {
    const u = `${PROD}/debug/source/${source}?type=${s.type}&id=${encodeURIComponent(s.tid)}&wait=14000`;
    const r = await fetch(u, { signal: AbortSignal.timeout(45000) });
    const j = await r.json().catch(() => null);
    const rec = { source, ...s, ms: Date.now() - t0, http: r.status, count: j?.count ?? null, cards: [] };
    for (const it of (j?.results || [])) {
      rec.cards.push({
        name: it?.name ?? null,
        title: it?.title ?? null,
        description: it?.description ?? null,
        releaseName: it?.releaseName ?? null,
        filename: it?.filename ?? null,
        meta: it?.meta ?? null,
      });
    }
    return rec;
  } catch (e) {
    return { source, ...s, ms: Date.now() - t0, error: e?.message || String(e) };
  }
}

// gentle concurrency 3 — /debug/source isolated probes are the documented
// instrument; never hammer production
const jobs = [];
for (const src of sources) for (const s of slate) jobs.push({ src, s });
const out = [];
let idx = 0;
async function worker() {
  while (idx < jobs.length) {
    const job = jobs[idx++];
    const rec = await probe(job.src, job.s);
    out.push(rec);
    const rel = rec.cards?.filter((c) => c.releaseName).length ?? 0;
    console.log(`[${rec.source}] ${rec.label} http=${rec.http} count=${rec.count} rel=${rel} ${rec.ms}ms${rec.error ? ' ERR=' + rec.error : ''}`);
  }
}
await Promise.all(Array.from({ length: 3 }, worker));

const fs = await import('fs');
fs.writeFileSync('/tmp/task507_forms.json', JSON.stringify(out, null, 1));
const relCards = out.reduce((n, r) => n + (r.cards?.filter((c) => c.releaseName).length ?? 0), 0);
console.log(`\nsaved /tmp/task507_forms.json — ${out.length} probes, ${relCards} cards with releaseName`);
