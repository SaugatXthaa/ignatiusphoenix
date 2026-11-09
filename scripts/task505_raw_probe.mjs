#!/usr/bin/env node
// Task 505 — verify-first raw-field probe for the formatter/badges task.
// Probes PRODUCTION /debug/source/{id} for a slate of titles, saves the RAW
// per-card fields (name/title/description/releaseName/filename + all meta keys)
// so the tag-presence census is measured, not guessed.
// Read-only: no code push, no config change.

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const slate = [
  // movies (2160p web-dl/remux class where PROPER/HYBRID/B&W/network tokens live)
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:872585' },   // Oppenheimer
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:438631' },   // Dune
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:693134' },   // Dune Part Two
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:414906' },   // The Batman
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:475557' },   // Joker
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:155' },      // The Dark Knight
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:496243' },   // Parasite
  { id: 'fourkhdhubone', type: 'movie', tid: 'tmdb:335984' },   // Blade Runner 2049
  // series (network-tag class: NF/AMZN/HMAX/Disney)
  { id: 'fourkhdhubone', type: 'series', tid: 'tmdb:66732:1:1' },  // Stranger Things (NF)
  { id: 'fourkhdhubone', type: 'series', tid: 'tmdb:119051:1:1' }, // Wednesday (NF)
  { id: 'fourkhdhubone', type: 'series', tid: 'tmdb:82856:1:1' },  // The Mandalorian (Disney+)
  { id: 'fourkhdhubone', type: 'series', tid: 'tmdb:100088:1:1' }, // The Last of Us (HBO/MAX)
  // peckle
  { id: 'peckle', type: 'movie', tid: 'tmdb:872585' },          // Oppenheimer
  { id: 'peckle', type: 'movie', tid: 'tmdb:438631' },          // Dune
  { id: 'peckle', type: 'series', tid: 'tmdb:66732:1:1' },      // Stranger Things
];

const out = [];
for (const s of slate) {
  const t0 = Date.now();
  try {
    const u = `${PROD}/debug/source/${s.id}?type=${s.type}&id=${encodeURIComponent(s.tid)}&wait=14000`;
    const r = await fetch(u, { signal: AbortSignal.timeout(40000) });
    const j = await r.json().catch(() => null);
    const rec = { ...s, ms: Date.now() - t0, http: r.status, count: j?.count ?? null, results: [] };
    for (const it of (j?.results || [])) {
      // keep every raw field we can see — no shaping
      rec.results.push({
        name: it?.name ?? null,
        title: it?.title ?? null,
        description: it?.description ?? null,
        releaseName: it?.releaseName ?? null,
        filename: it?.filename ?? null,
        meta: it?.meta ?? null,
        behaviorHints: it?.behaviorHints ?? null,
        url_host: (() => { try { return new URL(it?.url || 'x://d').host; } catch { return null; } })(),
      });
    }
    out.push(rec);
    console.log(`[${s.id}] ${s.tid} http=${r.status} count=${rec.count} in ${rec.ms}ms`);
  } catch (e) {
    out.push({ ...s, ms: Date.now() - t0, error: e?.message || String(e) });
    console.log(`[${s.id}] ${s.tid} ERROR ${e?.message || e}`);
  }
}
const fs = await import('fs');
fs.writeFileSync('/tmp/task505_raw_probe.json', JSON.stringify(out, null, 1));
console.log('saved /tmp/task505_raw_probe.json');
