#!/usr/bin/env node
// Task 507 — Phase 1b: slate-2 retry for the four sources that served 0 cards
// on the badge-rich slate (imdbplay / bollyflix / moviesmod / persianstremio).
// Ids verified in prior worklog tasks (Inception tmdb:27205 moviesdrivev2 Task-1417;
// tmdb:857598/872906/977942 in the persianstremio-imdbplay context; GoT tmdb:1399).
import fs from 'fs';

const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const sources = ['imdbplay', 'bollyflix', 'moviesmod', 'persianstremio'];
const slate = [
  { type: 'movie', tid: 'tmdb:27205', label: 'Inception' },
  { type: 'movie', tid: 'tmdb:857598', label: 'id857598' },
  { type: 'movie', tid: 'tmdb:872906', label: 'id872906' },
  { type: 'movie', tid: 'tmdb:977942', label: 'id977942' },
  { type: 'series', tid: 'tmdb:1399:1:1', label: 'GoT S01E01' },
];

async function probe(source, s) {
  const t0 = Date.now();
  try {
    const u = `${PROD}/debug/source/${source}?type=${s.type}&id=${encodeURIComponent(s.tid)}&wait=18000`;
    const r = await fetch(u, { signal: AbortSignal.timeout(50000) });
    const j = await r.json().catch(() => null);
    const rec = { source, ...s, ms: Date.now() - t0, http: r.status, count: j?.count ?? null, cards: [] };
    for (const it of (j?.results || [])) {
      rec.cards.push({ name: it?.name ?? null, title: it?.title ?? null,
        releaseName: it?.releaseName ?? null, meta: it?.meta ?? null });
    }
    return rec;
  } catch (e) {
    return { source, ...s, ms: Date.now() - t0, error: e?.message || String(e) };
  }
}

const jobs = [];
for (const src of sources) for (const s of slate) jobs.push({ src, s });
const out = [];
let idx = 0;
async function worker() {
  while (idx < jobs.length) {
    const job = jobs[idx++];
    const rec = await probe(job.src, job.s);
    out.push(rec);
    const rel = rec.cards?.filter((c) => (c.meta?.releaseName) || c.releaseName).length ?? 0;
    console.log(`[${rec.source}] ${rec.label} http=${rec.http} count=${rec.count} rel=${rel} ${rec.ms}ms${rec.error ? ' ERR=' + rec.error : ''}`);
  }
}
await Promise.all(Array.from({ length: 2 }, worker));
fs.writeFileSync('/tmp/task507_forms2.json', JSON.stringify(out, null, 1));
const relCards = out.reduce((n, r) => n + (r.cards?.filter((c) => (c.meta?.releaseName) || c.releaseName).length ?? 0), 0);
console.log(`\nsaved /tmp/task507_forms2.json — ${out.length} probes, ${relCards} cards with releaseName`);
