// Task 316 — dual pairs with BOTH languages in the PRIMARY list (the
// newly-fixed gesture) + cross-list control, against the local server.
const BASE = 'http://localhost:7161';
const cases = [
  { label: 'primary-only en+ar (NEW path)', type: 'movie', id: 'tt1375666', q: { sub_langs_primary: 'en,ar', sub_dual: 'on' }, expectDual: true },
  { label: 'primary-only fr+de (NEW path)', type: 'movie', id: 'tt1375666', q: { sub_langs_primary: 'fr,de', sub_dual: 'on' }, expectDual: true },
  { label: 'primary-only zh+ko (NEW path)', type: 'movie', id: 'tt1375666', q: { sub_langs_primary: 'zh,ko', sub_dual: 'on' }, expectDual: true },
  { label: 'cross-list en→es (control)', type: 'movie', id: 'tt1375666', q: { sub_langs_primary: 'en', sub_langs_secondary: 'es', sub_dual: 'on' }, expectDual: true },
  { label: 'single primary no secondary (no dual)', type: 'movie', id: 'tt1375666', q: { sub_langs_primary: 'en', sub_dual: 'on' }, expectDual: false },
];
let pass = 0, fail = 0;
for (const c of cases) {
  const q = new URLSearchParams(c.q);
  const r = await fetch(`${BASE}/subtitles/${c.type}/${encodeURIComponent(c.id)}.json?${q}`, { signal: AbortSignal.timeout(45000) });
  const j = await r.json().catch(() => ({ subtitles: [] }));
  const subs = j.subtitles || [];
  const duals = subs.filter((x) => /dual/i.test(x.label || '') || String(x.lang || '').includes('+'));
  let matOk = 0;
  for (const d of duals.slice(0, 2)) {
    try {
      const matUrl = String(d.url).replace(/^https:\/\/localhost/, 'http://localhost');
      const mr = await fetch(matUrl, { signal: AbortSignal.timeout(25000) });
      const vtt = await mr.text();
      if (mr.status === 200 && /WEBVTT/.test(vtt) && (vtt.match(/^(\d{2}:){2}\d{2}/gm) || []).length > 0) matOk++;
    } catch { /* materialize fail */ }
  }
  const ok = c.expectDual ? duals.length > 0 && matOk > 0 : duals.length === 0;
  if (ok) pass++; else fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${c.label}: duals=${duals.length} matOk=${matOk} total=${subs.length}`);
}
console.log(`\nRESULT: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
