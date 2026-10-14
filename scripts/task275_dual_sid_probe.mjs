// Task 275: dual-subtitles through the REAL sid flow (store→vault→engine→materialize)
const BASE = process.env.BASE || 'http://127.0.0.1:7000';
const KEYS = {
  subsource: 'sk_b88ab8364b74bb18b61ea0fa1dcbe0d74ae193ffaa9d88939becccfdc08e7f89',
  subdl: '9FGtT1tQMroz87mUBip1HxuvWIm18EpZ',
  wyzie: 'wyzie-91alxzq7czo78qr86vqpcdbtw2ui4g3w',
  jimaku: 'AAAAAAAARJkuAS4aX7sn-xgD9Kja2a2QKIMw296OgYIdwrmSfloYVoNtdw',
};
let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

// 1. persist config WITH keys + dual + langs
const sid = 'task275dual' + Date.now().toString(36);
const cfg = {
  source_cinewave: 'on',
  subsource_api_key: KEYS.subsource, subdl_api_key: KEYS.subdl,
  wyzie_api_key: KEYS.wyzie, jimaku_api_key: KEYS.jimaku,
  sub_langs_primary: 'en', sub_langs_secondary: 'es',
  sub_dual: 'on', subtitles_disabled: '',
};
const pr = await fetch(`${BASE}/api/config/${sid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cfg) });
ok(pr.status === 200 || pr.status === 204, 'config POST', `HTTP ${pr.status}`);

// 2. subtitles via sid → expect dual merged track
const sr = await fetch(`${BASE}/s${sid}/subtitles/movie/tt0111161.json`);
const sj = await sr.json();
ok(Array.isArray(sj?.subtitles) && sj.subtitles.length > 0, 'sid subtitles round', `${sj?.subtitles?.length} tracks`);
const dual = (sj?.subtitles || []).find(s => /dual/i.test(s.label || ''));
ok(Boolean(dual), 'dual merged track present', dual?.label);

// 3. materialize the dual track → real WebVTT with both languages
if (dual?.url) {
  const mr = await fetch(dual.url.replace('https://127.0.0.1', 'http://127.0.0.1'), { signal: AbortSignal.timeout(30000) });
  const body = await mr.text();
  ok(mr.status === 200 && /WEBVTT/i.test(body), 'dual track materializes', `${mr.status}, ${body.length}B`);
  const cues = body.split(/\r?\n\r?\n/).filter(b => b.includes('-->'));
  ok(cues.length > 20, 'dual cue count', `${cues.length} cues`);
  const twoLine = cues.filter(c => { const t = c.split(/\r?\n/).filter(l => l && !l.includes('-->') && !/^\d+$/.test(l)); return t.length >= 2; }).length;
  ok(twoLine > cues.length * 0.5, 'majority of cues carry BOTH languages', `${twoLine}/${cues.length} two-line cues`);
}

// 4. series dual round via sid (Frieren S1E1 en+es)
const sr2 = await fetch(`${BASE}/s${sid}/subtitles/series/tmdb:209867:1:1.json`);
const sj2 = await sr2.json();
const dual2 = (sj2?.subtitles || []).find(s => /dual/i.test(s.label || ''));
ok((sj2?.subtitles || []).length > 0, 'series sid subtitles round', `${sj2?.subtitles?.length} tracks`);
console.log(`   series dual label: ${dual2?.label || '(none)'}`);
if (dual2?.url) {
  const mr2 = await fetch(dual2.url.replace('https://127.0.0.1', 'http://127.0.0.1'), { signal: AbortSignal.timeout(30000) });
  const b2 = await mr2.text();
  ok(mr2.status === 200 && /WEBVTT/i.test(b2), 'series dual materializes', `${mr2.status}, ${b2.length}B`);
}

console.log(`\nTASK275 DUAL SID PROBE: ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
