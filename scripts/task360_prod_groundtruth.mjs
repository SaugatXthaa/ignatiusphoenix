// Task 360 — production ground-truth probes for the user-named sources.
// Probes /debug/source/:id (35s server cap, cache-bypassing scrape stage) with
// multiple titles per source, so every verdict below is MEASURED, not guessed.
// Usage: node task360_prod_groundtruth.mjs [concurrency]

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

// [sourceId, type, tmdbId(spec 'id:s:e' for series), label, why]
const PROBES = [
  // — user-named 0-stream sources —
  ['atlantic',    'movie',  '27205',            'Inception',        'named'],
  ['atlantic',    'series', '1396:1:1',         'Breaking Bad',     'named'],
  ['atlantic',    'series', '127532:1:1',       'SoloLeveling',     'named-anime'],
  ['bollyflix',   'movie',  '27205',            'Inception',        'named'],
  ['bollyflix',   'movie',  '693134',           'Dune 2',           'named'],
  ['bollyflix',   'series', '1396:1:1',         'Breaking Bad',     'named'],
  ['desiflix',    'movie',  '27205',            'Inception',        'named'],
  ['desiflix',    'movie',  '693134',           'Dune 2',           'named'],
  ['desiflix',    'series', '1396:1:1',         'Breaking Bad',     'named'],
  ['gogoanime',   'series', '134667:2:2',       'Sword S2E2',       'named-anime'],
  ['gogoanime',   'series', '127532:1:1',       'SoloLeveling',     'named-anime'],
  ['gogoanime',   'series', '209867:2:1',       'Frieren S2E1',     'named-anime'],
  ['katdrama',    'movie',  '27205',            'Inception',        'named-katmovies'],
  ['katdrama',    'movie',  '693134',           'Dune 2',           'named-katmovies'],
  ['katdrama',    'series', '1396:1:1',         'Breaking Bad',     'named-katmovies'],
  ['videasy',     'movie',  '27205',            'Inception',        'named'],
  ['videasy',     'series', '1396:1:1',         'Breaking Bad',     'named'],
  ['vidy',        'movie',  '27205',            'Inception',        'named-verify'],
  ['vidy',        'series', '1396:1:1',         'Breaking Bad',     'named-verify'],
  // — status "down" rows needing ground truth —
  ['stellarrip',  'movie',  '27205',            'Inception',        'down-row'],
  ['stellarrip',  'series', '1396:1:1',         'Breaking Bad',     'down-row'],
  ['stellarrip',  'series', '127532:1:1',       'SoloLeveling',     'down-row-anime'],
  ['rivestream',  'movie',  '27205',            'Inception',        'down-row'],
  ['rivestream',  'series', '127532:1:1',       'SoloLeveling',     'down-row'],
  ['anisnatch',   'series', '127532:1:1',       'SoloLeveling',     'down-row'],
  ['anisnatch',   'series', '209867:2:1',       'Frieren S2E1',     'down-row'],
  ['mapple',      'movie',  '27205',            'Inception',        'down-row-standing'],
  ['nxsha',       'movie',  '27205',            'Inception',        'down-row-standing'],
  // — "up + 0 streams" grace class: is the monitor lying? —
  ['cineby',      'movie',  '27205',            'Inception',        'grace-class'],
  ['cineby',      'movie',  '693134',           'Dune 2',           'grace-class'],
  ['uhdmovies',   'movie',  '27205',            'Inception',        'grace-class'],
  ['uhdmovies',   'movie',  '693134',           'Dune 2',           'grace-class'],
  ['aether',      'movie',  '27205',            'Inception',        'grace-class'],
  ['allwish',     'series', '127532:1:1',       'SoloLeveling',     'grace-class-anime'],
  ['allwish',     'series', '134667:2:2',       'Sword S2E2',       'grace-class-anime'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probeOne(sourceId, type, spec, label, why) {
  const idParam = type === 'movie' ? `tmdb:${spec}` : `tmdb:${spec}`;
  const url = `${BASE}/debug/source/${sourceId}?type=${type}&id=${encodeURIComponent(idParam)}`;
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const j = await res.json();
    const dt = Date.now() - t0;
    const out = {
      source: sourceId, type, label, why, id: idParam,
      httpStatus: res.status, count: j.count ?? null,
      timedOut: !!j.timedOut, error: j.error || null,
      durationMs: j.durationMs ?? dt,
      sample: (j.results || []).slice(0, 3).map((r) => ({
        format: r.format, title: (r.meta && r.meta.title) || '', url: String(r.url || '').slice(0, 90),
      })),
      logTail: (j.logs || []).slice(-6),
    };
    return out;
  } catch (e) {
    return { source: sourceId, type, label, why, id: idParam, httpStatus: 0, count: null, fetchError: String(e?.message || e).slice(0, 80), durationMs: Date.now() - t0 };
  } finally { clearTimeout(timer); }
}

async function main() {
  const conc = Math.max(1, Number(process.argv[2]) || 4);
  const results = [];
  let i = 0;
  const runners = Array.from({ length: conc }, async () => {
    while (i < PROBES.length) {
      const p = PROBES[i++];
      const r = await probeOne(...p);
      const c = r.count === null ? (r.timedOut ? 'TIMEOUT' : (r.fetchError || r.error || '?')) : r.count;
      console.log(`[${new Date().toISOString().slice(11, 19)}] ${r.source.padEnd(11)} ${r.label.padEnd(14)} → ${String(c).padEnd(8)} (${Math.round((r.durationMs || 0) / 100) / 10}s)`);
      results.push(r);
      await sleep(800);
    }
  });
  await Promise.all(runners);
  const fs = await import('fs');
  const outPath = '/home/z/my-project/scripts/task360_groundtruth_results.json';
  fs.writeFileSync(outPath, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
  console.log(`\nsaved ${results.length} rows → ${outPath}`);

  // quick verdict table
  console.log('\n=== VERDICT TABLE (per source: delivered/total probes) ===');
  const bySrc = {};
  for (const r of results) {
    bySrc[r.source] = bySrc[r.source] || { ok: 0, total: 0, streams: 0, notes: [] };
    bySrc[r.source].total++;
    if (r.count > 0) { bySrc[r.source].ok++; bySrc[r.source].streams += r.count; }
    else if (r.count === 0) bySrc[r.source].notes.push(`${r.label}:0`);
    else bySrc[r.source].notes.push(`${r.label}:${r.timedOut ? 'TIMEOUT' : (r.fetchError || r.error || 'err').slice(0, 40)}`);
  }
  for (const [id, v] of Object.entries(bySrc)) {
    console.log(`${id.padEnd(11)} ${v.ok}/${v.total} delivered, streams=${v.streams}  ${v.notes.join(' | ')}`);
  }
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
