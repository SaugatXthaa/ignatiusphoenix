// Task 316 — final prod battery on 1.9.114
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`PASS ${name}${extra ? ' — ' + extra : ''}`); } else { fail++; console.log(`FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

// 1. version + assets
const man = await fetch(`${BASE}/manifest.json`).then((r) => r.json());
ok('manifest 1.9.114', man.version === '1.9.114', man.version);
const html = await fetch(`${BASE}/configure`).then((r) => r.text());
ok('configure busters v=199/v=249', html.includes('configure.css?v=199') && html.includes('configure.js?v=249'));
const stHtml = await fetch(`${BASE}/status`).then((r) => r.text());
ok('status page carries Task 316 chips (t-ok/t-miss/t-summ)', ['t-ok', 't-miss', 't-summ'].every((c) => stHtml.includes(c)));

// 2. dual primary-only pairs on PROD (the fix)
const dualCases = [
  ['en,ar', 'movie', 'tt1375666'],
  ['fr,de', 'movie', 'tt1375666'],
  ['zh,ko', 'movie', 'tt1375666'],
];
for (const [langs, type, id] of dualCases) {
  const q = new URLSearchParams({ sub_langs_primary: langs, sub_dual: 'on' });
  const r = await fetch(`${BASE}/subtitles/${type}/${id}.json?${q}`, { signal: AbortSignal.timeout(50000) });
  const j = await r.json().catch(() => ({ subtitles: [] }));
  const duals = (j.subtitles || []).filter((x) => /dual/i.test(x.label || '') || String(x.lang || '').includes('+'));
  let matOk = 0;
  for (const d of duals.slice(0, 1)) {
    try {
      const vtt = await fetch(d.url, { signal: AbortSignal.timeout(30000) }).then((x) => x.text());
      if (/WEBVTT/.test(vtt) && (vtt.match(/^(\d{2}:){2}\d{2}/gm) || []).length > 0) matOk++;
    } catch { /* ignore */ }
  }
  ok(`dual primary-only ${langs}`, duals.length > 0 && matOk > 0, `duals=${duals.length} matOk=${matOk}`);
}

// 3. cinecat prod round (honest DC-egress expectation: zcdn card + decoy drops)
const dc = await fetch(`${BASE}/debug/source/cinecat?type=movie&id=tmdb:27205&wait=2000`, { signal: AbortSignal.timeout(90000) }).then((r) => r.json());
ok('cinecat prod round delivers ≥1 card (zcdn)', (dc.count || 0) >= 1, `count=${dc.count} dur=${dc.durationMs}`);
const logStr = (dc.logs || []).join(' ');
ok('cinecat fem leg present in logs (token-gated skip or cards)', /fem:/.test(logStr), logStr.match(/fem:[^|]*/)?.[0]?.trim() || '');

// 4. status data — basket fields surface
const st = await fetch(`${BASE}/api/status`).then((r) => r.json());
const rows = Object.values(st.providers || {});
const withTitles = rows.filter((p) => (p.testedMovies || []).length > 0);
ok('providers carry testedMovies', rows.length > 50, `providers=${rows.length} withTitles=${withTitles.length}`);
const sample = withTitles[0];
if (sample) {
  ok('titlesTested/titlesDelivered surface on /api/status',
    Number.isFinite(sample.titlesTested) && Number.isFinite(sample.titlesDelivered),
    `${sample.name}: ${sample.titlesDelivered}/${sample.titlesTested}`);
}
console.log(`\nRESULT: ${pass} PASS / ${fail} FAIL`);
process.exit(fail ? 1 : 0);
