// Task 416 — status-vs-truth audit: probe EVERY flagged row of prod /api/status
// through the real /debug/source chain (same vantage as the monitor), with
// class-matched titles read from the live /sources.json tags. Verdict per row:
// does the source deliver NOW while status says down (wrong) / up-0 (grace)?
import fs from 'node:fs';
const PROD = 'https://ignatiusphoenix-7u20.onrender.com';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const src = await fetch(`${PROD}/sources.json`).then(r => r.json());
const TAGS = Object.fromEntries(src.map(s => [s.id, s.tags || []]));
const animeOnly = Object.fromEntries(src.map(s => [s.id, !!s.animeOnly]));

// class-matched probe per source (Task-410 doctrine: probe what it SERVES)
const PROBES = {
  movie:   { type: 'movie',  id: 'tt1375666', label: 'Inception' },
  series:  { type: 'series', id: 'tt0944947:1:1', label: 'Breaking Bad S1E1' },
  anime:   { type: 'series', id: 'tmdb:85937:1:1', label: 'Demon Slayer S1E1' },
  solo:    { type: 'series', id: 'tmdb:127532:1:1', label: 'Solo Leveling S1E1' },
  sword:   { type: 'series', id: 'tmdb:134667:2:2', label: 'Sword S2E2' },
  squid1:  { type: 'series', id: 'tmdb:93405:1:1', label: 'Squid Game S1E1' },
  squid3:  { type: 'series', id: 'tmdb:93405:3:1', label: 'Squid Game S3E1' },
  rrr:     { type: 'movie',  id: 'tt8178634', label: 'RRR' },
};
function probesFor(id) {
  const tg = TAGS[id] || [];
  if (id === 'asiantv') return [PROBES.squid1, PROBES.squid3];
  if (animeOnly[id]) return [PROBES.anime, PROBES.solo];
  const list = [];
  list.push(tg.includes('Anime') ? PROBES.anime : (/(hind|bolly|desi|rog)/.test(id) ? PROBES.rrr : PROBES.movie));
  if (tg.includes('Anime')) list.push(PROBES.solo);
  else list.push(PROBES.series);
  return list;
}

// the flagged rows from the prod /api/status pull (2026-10-31 sweep 3)
const DOWN = ['videasy', 'desiflix', 'animesuge', 'bollyflix', 'vidy', 'asiantv'];
const GRACE = ['animo', 'animegg', 'hindmoviez', 'animesdigital', 'itachi', 'hindmovie', 'anichan', 'rogmovies', 'fourkhdhubone', 'nikastream', 'hdhub4uv2', 'animelover', 'cinelite', 'gogoanime', 'atlantic'];
// walls + upstream-degraded already proven THIS WINDOW by Task 415 (skip re-probe):
// animotvslash, anisnatch, hdfilme, katdrama — CF walls / upstream restructure.

async function probe(sourceId, p) {
  for (let tries = 0; tries < 3; tries++) {
    const t0 = Date.now();
    try {
      const r = await fetch(`${PROD}/debug/source/${encodeURIComponent(sourceId)}?type=${p.type}&id=${encodeURIComponent(p.id)}&wait=2`, { signal: AbortSignal.timeout(90000) });
      const b = await r.json().catch(() => null);
      if (r.status !== 429) return { http: r.status, count: b?.count ?? null, ms: Date.now() - t0, logs: (b?.logs || []).slice(0, 4) };
      await sleep(8000);
    } catch (e) {
      if (tries === 2) return { http: 0, err: String(e?.name || e), ms: Date.now() - t0 };
      await sleep(4000);
    }
  }
  return { http: 429 };
}

const rows = [];
for (const id of [...DOWN, ...GRACE]) {
  const kind = DOWN.includes(id) ? 'DOWN' : 'GRACE(up+0)';
  const ps = probesFor(id);
  const results = [];
  for (const p of ps) {
    const r = await probe(id, p);
    results.push({ probe: p.label, ...r });
    process.stdout.write(`  [${kind}] ${id.padEnd(15)} ${p.label.padEnd(20)} → ${r.count != null ? r.count + ' cards' : r.err || ('http ' + r.http)} (${Math.round(r.ms / 100) / 10}s)\n`);
    await sleep(2500);
  }
  const delivered = results.find(r => (r.count | 0) > 0);
  rows.push({ id, statusFlag: kind, delivered: !!delivered, via: delivered?.probe || null, results });
  console.log(`  ⇒ ${id}: ${delivered ? 'DELIVERS via ' + delivered.probe + ' (' + delivered.count + ' cards)' : 'zero on all class probes'}`);
}

fs.writeFileSync('/tmp/task416_status_truth.json', JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
console.log('written /tmp/task416_status_truth.json');
