// Task 316 — local background sweep report: multi-title coverage + verdict sanity
const BASE = 'http://localhost:7161';
const st = await fetch(`${BASE}/api/status`).then((r) => r.json());
const rows = Object.values(st.providers || {});
const withTitles = rows.filter((p) => (p.testedMovies || []).length > 0);
const up = rows.filter((p) => p.status === 'up').length;
const down = rows.filter((p) => p.status === 'down').length;
const unknown = rows.filter((p) => p.status === 'unknown').length;
console.log(`providers=${rows.length} withTitleData=${withTitles.length} up=${up} down=${down} unknown=${unknown}`);
const cov = {};
for (const p of withTitles) {
  const k = `${p.titlesTested}t`;
  cov[k] = (cov[k] || 0) + 1;
}
console.log('basket-size histogram:', JSON.stringify(cov));
console.log('\n-- DOWN sources (expect: genuinely dead upstreams only) --');
for (const p of rows.filter((x) => x.status === 'down')) {
  console.log(`  ${p.name}: ${p.error} (${p.titlesDelivered}/${p.titlesTested})`);
}
console.log('\n-- sample UP cards --');
for (const id of ['cinecat', 'cineby', 'vienna', 'vidy']) { // (stellar out 2026-10 — user request; vidy is a stable QHD sample)
  const p = (st.providers || {})[id];
  if (!p || !(p.testedMovies || []).length) continue;
  console.log(`  ${p.name}: ${p.status} ${p.titlesDelivered}/${p.titlesTested} — ${p.testedMovies.map((t) => `${t.success ? '✓' : '✕'}${t.streamCount}`).join(' ')}`);
}
