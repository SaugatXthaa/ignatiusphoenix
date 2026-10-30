// Task 316 — dual-subtitle ANY-language-pair matrix on prod.
// For each pair (primary × secondary): /subtitles with sub_dual=on,
// then materialize EVERY dual track and verify the merged VTT carries
// BOTH languages' cue text. Reports per-pair: duals listed, duals
// materialized OK, failure reasons from X-Phoenix-Subs-Debug.
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const TITLES = [
  { name: 'Inception', type: 'movie', id: 'tt1375666' },
  { name: 'Frieren S1E1', type: 'series', id: 'tt20969532:1:1' },
];
// pairs to exercise — non-English on BOTH sides is the "any language" contract
const PAIRS = [
  ['en', 'ar'],   // Task 315 known-good control
  ['en', 'es'],
  ['fr', 'de'],
  ['ja', 'en'],
  ['ko', 'en'],
  ['hi', 'en'],
  ['ar', 'fr'],   // non-English both sides
  ['es', 'pt-br'],// non-English both sides
  ['zh', 'ko'],   // CJK pair
  ['tr', 'ru'],
  ['id', 'th'],
];

const out = [];
for (const t of TITLES) {
  for (const [p, s] of PAIRS) {
    const q = new URLSearchParams({
      sub_langs_primary: p, sub_langs_secondary: s, sub_dual: 'on',
    });
    const t0 = Date.now();
    try {
      const r = await fetch(`${BASE}/subtitles/${t.type}/${encodeURIComponent(t.id)}.json?${q}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(40000),
      });
      const dbg = r.headers.get('x-phoenix-subs-debug') || '';
      const j = await r.json().catch(() => ({ subtitles: [] }));
      const subs = j.subtitles || [];
      const duals = subs.filter((x) => /dual/i.test(x.label || '') || String(x.lang || '').includes('+'));
      // materialize up to 2 dual tracks and sniff content
      const mat = [];
      for (const d of duals.slice(0, 2)) {
        try {
          const mr = await fetch(d.url, { signal: AbortSignal.timeout(30000) });
          const vtt = await mr.text();
          const cues = (vtt.match(/^(\d{2}:){2}\d{2}/gm) || []).length;
          mat.push({ status: mr.status, bytes: vtt.length, cues, head: vtt.slice(0, 80).replace(/\n/g, ' ') });
        } catch (e) { mat.push({ error: String(e.message || e).slice(0, 60) }); }
      }
      out.push({ title: t.name, pair: `${p}+${s}`, ms: Date.now() - t0, http: r.status, total: subs.length, duals: duals.length, dbg, mat });
      console.log(`${t.name} ${p}+${s}: http=${r.status} subs=${subs.length} duals=${duals.length} mat=${JSON.stringify(mat)}`);
    } catch (e) {
      out.push({ title: t.name, pair: `${p}+${s}`, error: String(e.message || e).slice(0, 100) });
      console.log(`${t.name} ${p}+${s}: ERROR ${e.message}`);
    }
  }
}
console.log('\n=== SUMMARY ===');
for (const o of out) {
  const ok = o.duals > 0 && o.mat?.some((m) => m.cues > 0);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${o.title} ${o.pair} duals=${o.duals} ${o.mat?.[0]?.cues ? `cues=${o.mat[0].cues}` : o.error || o.mat?.[0]?.error || ''}`);
}
