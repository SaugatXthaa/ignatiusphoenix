// Task 279 — dual-subtitles E2E with REAL provider keys, any-pair orders:
//   en+ne, en+ko, ko+ne (user: "English and nepali, or english and korean,
//   or korean and nepali as per users wants") — sid-config flow end to end:
//   POST /api/config/<sid> (keys + langs + dual) → GET /s<sid>/subtitles →
//   materialize a dual track → parse VTT → verify BOTH languages render.
// Run: node scripts/task277_load_keys.js scripts/task279_dual_e2e.mjs <BASE> <mode>
//   mode=local (default) | prod
const BASE = process.argv[2] || 'http://127.0.0.1:7333';
const MODE = process.argv[3] || 'local';
const KEYS = {
  subsource: process.env.T275_SUBSOURCE_KEY || '',
  subdl: process.env.T275_SUBDL_KEY || '',
  wyzie: process.env.T275_WYZIE_KEY || '',
  jimaku: process.env.T275_JIMAKU_KEY || '',
};

let pass = 0, fail = 0;
const ok = (c, n, d = '') => { if (c) { pass++; console.log(`PASS ${n}${d ? ' :: ' + d : ''}`); } else { fail++; console.log(`FAIL ${n}${d ? ' :: ' + d : ''}`); } };

const mkCfg = (primary, secondary) => ({
  source_cinewave: 'on',
  subsource_api_key: KEYS.subsource, subdl_api_key: KEYS.subdl,
  wyzie_api_key: KEYS.wyzie, jimaku_api_key: KEYS.jimaku,
  sub_langs_primary: primary.join(','),
  sub_langs_secondary: secondary.join(','),
  sub_dual: 'on', subtitles_disabled: '',
});

async function sidRound(name, primary, secondary, id, type = 'movie') {
  const sid = 'task279' + Math.random().toString(36).slice(2, 8);
  const pr = await fetch(`${BASE}/api/config/${sid}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(mkCfg(primary, secondary)) });
  ok(pr.status === 200 || pr.status === 204, `${name}: config saved`, `HTTP ${pr.status}`);
  const sr = await fetch(`${BASE}/s${sid}/subtitles/${type}/${id}.json`, { signal: AbortSignal.timeout(30000) });
  let sj = await sr.json();
  // Cold-cache route: the 5.5s bounded race may return empty while the
  // search keeps warming in the background — one retry collects the warmed
  // answer (the designed picker behavior).
  if (!sj?.subtitles?.length) {
    await new Promise((r) => setTimeout(r, 4000));
    sj = await (await fetch(`${BASE}/s${sid}/subtitles/${type}/${id}.json`, { signal: AbortSignal.timeout(30000) })).json();
  }
  const subs = sj?.subtitles || [];
  const want = `${primary[0]}+${secondary[0]}`;
  // Dual tracks are identified by the engine's pair label suffix "(Dual)" —
  // NOT by /dual/i on the label (release names like "Nachalo.2010.DUAL.BDRip"
  // false-positive single tracks).
  const duals = subs.filter((s) => String(s.label || '').endsWith('(Dual)'));
  ok(subs.length > 0, `${name}: tracks returned`, `${subs.length} tracks`);
  const pair = duals.find((s) => (s.lang || '').includes(want)) || null;
  return { subs, duals, pair, sid };
}

async function materializeAndCheck(url, name, secondaryLangName) {
  const u = MODE === 'local' ? url.replace('https://127.0.0.1', 'http://127.0.0.1') : url;
  const mr = await fetch(u, { signal: AbortSignal.timeout(40000) });
  const body = await mr.text();
  ok(mr.status === 200 && /WEBVTT/i.test(body.slice(0, 200)), `${name}: materializes to VTT`, `HTTP ${mr.status}, ${body.length}B`);
  if (mr.status !== 200) return;
  const cues = body.split(/\r?\n\r?\n/).filter((b) => b.includes('-->'));
  ok(cues.length > 10, `${name}: cue count`, `${cues.length} cues`);
  const bold = cues.filter((c) => /<b>/.test(c)).length;
  const italic = cues.filter((c) => /<i>> /.test(c)).length;
  ok(bold > cues.length * 0.5, `${name}: primary line bold on majority`, `${bold}/${cues.length}`);
  ok(italic > cues.length * 0.25, `${name}: secondary (${secondaryLangName}) italic line present on ≥25%`, `${italic}/${cues.length}`);
}

// ── Rounds ────────────────────────────────────────────────────────────────
const TARGETS = [
  ['en+ko (Inception)', ['en'], ['ko'], 'tt1375666', 'movie', 'Korean'],
  ['en+ne (Inception)', ['en'], ['ne'], 'tt1375666', 'movie', 'Nepali'],
  ['ko+ne (Inception)', ['ko'], ['ne'], 'tt1375666', 'movie', 'Nepali'],
  ['en+ne (Shawshank)', ['en'], ['ne'], 'tt0111161', 'movie', 'Nepali'],
  ['en+ne (Infinity War)', ['en'], ['ne'], 'tt4154756', 'movie', 'Nepali'],
  ['ko+ne series (KatDrama S1E1)', ['ko'], ['ne'], 'tt10919420:1:1', 'series', 'Nepali'],
];

for (const [name, primary, secondary, id, type, secName] of TARGETS) {
  try {
    const r = await sidRound(name, primary, secondary, id, type);
    const pairLabels = r.duals.map((d) => d.label || d.lang).join(' | ');
    ok(Boolean(r.pair), `${name}: dual pair listed`, pairLabels || `duals: ${r.duals.length}`);
    if (r.pair?.url) await materializeAndCheck(r.pair.url, name, secName);
  } catch (e) {
    ok(false, `${name}: round threw`, e?.message || String(e));
  }
}

console.log(`\nTASK279 DUAL E2E (${MODE}): ${pass} pass / ${fail} fail`);
process.exit(fail > 0 ? 1 : 0);
