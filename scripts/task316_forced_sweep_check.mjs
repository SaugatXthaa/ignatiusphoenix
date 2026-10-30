// Task 316 — trigger a forced sweep locally and sample provider cards
const BASE = 'http://localhost:7161';
const r0 = await fetch(`${BASE}/api/status/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch((e) => null);
console.log('refresh trigger:', r0 ? r0.status : 'fail');
// poll until sweeping goes false (bounded 8 min)
const t0 = Date.now();
let sweeping = true;
while (Date.now() - t0 < 480000) {
  await new Promise((r) => setTimeout(r, 15000));
  const s = await fetch(`${BASE}/api/status`).then((x) => x.json()).catch(() => null);
  sweeping = Boolean(s?.sweeping);
  process.stdout.write(`.${sweeping ? '' : 'DONE'}`);
  if (!sweeping) break;
}
console.log(`\nsweep finished at ${Math.round((Date.now() - t0) / 1000)}s`);
const st = await fetch(`${BASE}/api/status`).then((x) => x.json());
const rows = Object.values(st.providers || {});
const withTitles = rows.filter((p) => (p.testedMovies || []).length > 0);
console.log(`providers=${rows.length} withTitleData=${withTitles.length}`);
let up = 0, down = 0, unknown = 0;
for (const p of rows) {
  if (p.status === 'up') up++;
  else if (p.status === 'down') down++;
  else unknown++;
}
console.log(`up=${up} down=${down} unknown=${unknown}`);
// sample cards
for (const id of ['cinecat', 'cineby', 'cinebyrocks', 'castle', 'zcdn2', 'hianime']) {
  const p = (st.providers || {})[id];
  if (!p) continue;
  console.log(`\n== ${p.name}: ${p.status} | ${p.titlesDelivered}/${p.titlesTested} titles | ${p.totalStreamsFound} streams | ${p.error || 'ok'}`);
  for (const t of (p.testedMovies || []).slice(0, 8)) console.log(`   ${t.success ? '✓' : '✕'} ${t.label}: ${t.streamCount} (${t.responseTimeMs}ms) ${t.error || ''}`);
}
