// Task 423 probe #2 — the decisive configured-account tests on prod.
// ① movie dual-file Korean-glyph verification (the user's exact pair: en+ko)
// ② series (colon form) under the SAME configured account — Squid Game S1E1
// ③ anime series (AoT S1E1) under the same account
// ④ /stream cards' embedded subtitle tracks for both series (Nuvio picker face)
// Throwaway purged at the end.

const BASE = process.env.PHOENIX_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task423-throwaway-pw';

const HANGUL = /[\uAC00-\uD7AF]/;
const j = async (label, url, opts = {}, timeoutMs = 90000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    console.log(`\n== ${label} -> HTTP ${res.status} ${url}`);
    if (dbg.subsDebug) console.log('   debug:', dbg.subsDebug);
    return { status: res.status, body, dbg };
  } finally { clearTimeout(t); }
};

const summarize = (subs) => {
  const langs = {};
  for (const s of subs) langs[s.lang] = (langs[s.lang] || 0) + 1;
  return `tracks=${subs.length} dual=${subs.filter(s => s.dual).length} langs=${JSON.stringify(langs)}`;
};

const save = await j('save throwaway #2', '/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on' } }),
}, 30000);
const uuid = save.body?.userUUID;
if (!uuid) { console.log('SAVE FAILED', JSON.stringify(save.body).slice(0, 200)); process.exit(1); }
const sid = 'u' + uuid.replace(/-/g, '');
console.log('   sid:', sid);

try {
  // ① movie + Korean glyph check inside the dual track
  const mv = await j('movie Inception (s-form)', `/su${sid}/subtitles/movie/tt1375666.json`);
  const mvSubs = mv.body?.subtitles || [];
  console.log('  ', summarize(mvSubs));
  const duals = mvSubs.filter(s => s.dual);
  for (const d of duals.slice(0, 2)) {
    const res = await fetch(d.url);
    const text = await res.text();
    const cues = (text.match(/-->/g) || []).length;
    // grab a cue that contains Hangul, print it
    const blocks = text.split(/\n\n/).filter(b => HANGUL.test(b) && b.includes('-->'));
    console.log(`   DUAL FILE ${res.status} cues=${cues} bytes=${text.length} hangulCues=${blocks.length}`);
    if (blocks[0]) console.log('   sample dual cue:', blocks[0].replace(/\n/g, ' ⏎ ').slice(0, 220));
    else {
      // maybe Korean is stripped — print any mid-file cue
      const any = text.split(/\n\n/).filter(b => b.includes('-->'))[50];
      console.log('   NO HANGUL FOUND. cue#50:', any?.replace(/\n/g, ' ⏎ ')?.slice(0, 200));
    }
  }

  // ② series under the configured account (colon form)
  for (const [label, path] of [
    ['series SquidGame S1E1 (s-form)', `/su${sid}/subtitles/series/tt10919420:1:1.json`],
    ['series AoT S1E1 (s-form)', `/su${sid}/subtitles/series/tt2560140:1:1.json`],
  ]) {
    const r = await j(label, path);
    const subs = r.body?.subtitles || [];
    console.log('  ', summarize(subs));
    console.log('   dualRows:', subs.filter(s => s.dual).map(s => `${s.lang}|${s.label}`));
    console.log('   koRows:', subs.filter(s => s.lang === 'ko').slice(0, 3).map(s => `${s.lang}|${String(s.label).slice(0, 40)}`));
  }

  // ④ stream cards' embedded subtitle tracks (Nuvio picker face)
  for (const [label, path] of [
    ['stream Inception cards', `/su${sid}/stream/movie/tt1375666.json`],
    ['stream SquidGame cards', `/su${sid}/stream/series/tt10919420:1:1.json`],
  ]) {
    const r = await j(label, path, {}, 120000);
    const streams = r.body?.streams || [];
    let withSubs = 0, dualCards = 0, koCards = 0, totalTracks = 0;
    const samples = [];
    for (const st of streams) {
      const tr = st?.subtitles || [];
      if (tr.length) withSubs++;
      totalTracks += tr.length;
      if (tr.some(t => t.dual || /dual/i.test(String(t.label || '')))) { dualCards++; samples.push(tr.find(t => t.dual || /dual/i.test(String(t.label || '')))); }
      if (tr.some(t => t.lang === 'ko' || /korean/i.test(String(t.label || '')))) koCards++;
    }
    console.log(`   cards=${streams.length} cardsWithSubs=${withSubs} totalTracks=${totalTracks} dualCards=${dualCards} koCards=${koCards}`);
    if (samples[0]) console.log('   sample card dual track:', JSON.stringify(samples[0]).slice(0, 160));
  }
} finally {
  const del = await j('purge throwaway #2', `/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000);
  console.log('\npurge:', del.status, JSON.stringify(del.body).slice(0, 100));
}
