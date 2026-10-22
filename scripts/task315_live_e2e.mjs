// Task 315 LIVE e2e — the user's exact report, end to end on a locally booted
// server against REAL upstreams (Obsession tt37287335):
//   ① no track labeled English renders Arabic/other-script content
//     (img_5237/5238 bug), ② relabeled Arabic tracks ship under their REAL
//     name, ③ the dual (ENG+ARA) track lists AND materializes with both
//     scripts + the › marker ("still no dual subtitles" — starved-by-mislabel
//     class), ④ /stream cards carry honest labels too.
// Run: node scripts/task315_live_e2e.mjs   (boots + kills its own server)
import { spawn } from 'node:child_process';

const PORT = process.env.PORT || 7339;
const BASE = `http://127.0.0.1:${PORT}`;
const ID = 'tt37287335';
const Q = 'sub_langs_primary=en&sub_langs_secondary=ar&sub_dual=on';

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log(`  PASS: ${name} ${extra}`); } else { fail++; console.log(`  FAIL: ${name} ${extra}`); } };

const detect = (text) => {
  const ar = String(text).match(/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/g);
  if (ar && ar.length >= 12) return 'ar';
  const ko = String(text).match(/[\uac00-\ud7af]/g); if (ko && ko.length >= 12) return 'ko';
  const ja = String(text).match(/[\u3040-\u30ff]/g); if (ja && ja.length >= 12) return 'ja';
  const cyr = String(text).match(/[\u0400-\u04ff]/g); if (cyr && cyr.length >= 12) return 'cyrillic';
  const dev = String(text).match(/[\u0900-\u097f]/g); if (dev && dev.length >= 12) return 'devanagari';
  const lat = String(text).match(/[A-Za-z]/g); if (lat && lat.length >= 20) return 'latin';
  return null;
};
const toLocal = (u) => String(u).replace(/^https:\/\/[^/]+/, BASE);
const contentOf = async (url, ms = 25000) => {
  try { const r = await fetch(toLocal(url), { signal: AbortSignal.timeout(ms) }); return { status: r.status, text: await r.text() }; }
  catch (e) { return { status: 0, text: '', err: String(e.message || e).slice(0, 60) }; }
};

const srv = spawn(process.execPath, ['src/index.js'], { env: { ...process.env, PORT: String(PORT), SELF_PING: 'off' }, stdio: ['ignore', 'pipe', 'pipe'] });
const srvLog = [];
srv.stdout.on('data', (d) => srvLog.push(String(d)));
srv.stderr.on('data', (d) => srvLog.push(String(d)));

async function waitForBoot() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(2000) }); if (r.ok) return true; } catch { /* booting */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

try {
  const up = await waitForBoot();
  ck('server boots', up);
  if (!up) throw new Error('no server');
  const h = await (await fetch(`${BASE}/health`)).json();
  ck('health reports 1.9.113', String(h.version) === '1.9.113', `got ${h.version}`);

  // 1) /subtitles with the user's title, en+ar+dual
  console.log('  ... /subtitles engine round (real upstreams, may take ~20-40s cold)');
  const t0 = Date.now();
  const sub = await (await fetch(`${BASE}/subtitles/movie/${ID}.json?${Q}`, { signal: AbortSignal.timeout(150000) })).json();
  const tracks = sub.subtitles || [];
  ck(`/subtitles answers tracks (${tracks.length}) in ${((Date.now() - t0) / 1000).toFixed(1)}s`, tracks.length > 0);
  const arTracks = tracks.filter((t) => String(t.lang).startsWith('ar'));
  const enTracks = tracks.filter((t) => String(t.lang) === 'en');
  const dual = tracks.find((t) => /Dual \(ENG\+ARA\)/i.test(t.label || ''));
  ck('Arabic-labeled tracks exist under their REAL name', arTracks.length > 0, `(${arTracks.length} tracks: ${arTracks.slice(0, 2).map((t) => t.label).join(' | ')})`);
  ck('the Dual (ENG+ARA) track is listed', Boolean(dual), dual ? dual.label : '');

  // 2) honesty content checks: en tracks must be Latin; ar tracks must be Arabic
  const sample = [...enTracks.slice(0, 6), ...arTracks.slice(0, 4)];
  const verdicts = await Promise.all(sample.map(async (t) => ({ t, c: await contentOf(t.url) })));
  let enBad = 0, enChecked = 0, arBad = 0, arChecked = 0;
  for (const { t, c } of verdicts) {
    if (c.status !== 200 || !c.text) continue;
    const script = detect(c.text.slice(0, 16384)) || detect(c.text.slice(Math.floor(c.text.length * 0.3), Math.floor(c.text.length * 0.3) + 16384));
    if (String(t.lang) === 'en') { enChecked++; if (script && script !== 'latin') enBad++; }
    else if (String(t.lang).startsWith('ar')) { arChecked++; if (script !== 'ar') arBad++; }
  }
  ck(`no English-labeled track carries non-Latin content (${enChecked} checked, ${enBad} bad)`, enChecked > 0 && enBad === 0);
  ck(`every Arabic-labeled track IS Arabic script (${arChecked} checked, ${arBad} bad)`, arChecked > 0 && arBad === 0);

  // 3) dual materializes: both scripts + › marker + <b> repo format
  if (dual) {
    const d = await contentOf(dual.url, 45000);
    const txt = d.text || '';
    // primary <b> lines carry real English dialogue ("You're the only person
    // that I've ever...") — count Latin WORDS, not consecutive chars
    // (apostrophes/spaces break naive {20,} runs on short dialogue lines).
    const latinWords = (txt.replace(/<[^>]+>/g, ' ').match(/[A-Za-z']+/g) || []).filter((w) => w.length >= 2).length;
    const hasLatin = latinWords > 200;
    const hasArabic = /[\u0600-\u06ff]/.test(txt);
    ck(`dual materializes ${txt.length}B`, d.status === 200 && txt.length > 2000);
    ck('dual carries English primary text', hasLatin);
    ck('dual carries Arabic secondary text', hasArabic);
    ck('dual carries the › secondary marker (repo format)', txt.includes('\u203a'));
    ck('dual carries <b> paired lines', txt.includes('<b>'));
  }

  // 4) /stream cards carry the honest set too
  console.log('  ... /stream round (sources resolve in parallel, ~30-60s)');
  const st = await (await fetch(`${BASE}/stream/movie/${ID}.json?${Q}`, { signal: AbortSignal.timeout(180000) })).json();
  const cards = st.streams || [];
  const cardsWithSubs = cards.filter((c) => Array.isArray(c.subtitles) && c.subtitles.length);
  const cardEnBad = [];
  for (const c of cardsWithSubs.slice(0, 8)) {
    const enSub = (c.subtitles || []).find((s) => String(s.lang) === 'en');
    if (!enSub) continue;
    const r = await contentOf(enSub.url, 20000);
    if (r.status !== 200 || !r.text) continue;
    const script = detect(r.text.slice(0, 16384)) || detect(r.text.slice(Math.floor(r.text.length * 0.3), Math.floor(r.text.length * 0.3) + 16384));
    if (script && script !== 'latin') cardEnBad.push(c.name?.split('\n')[0]);
  }
  ck(`/stream cards ship subtitles (${cardsWithSubs.length} cards)`, cardsWithSubs.length > 0);
  ck(`card English tracks content-clean (sample 8, ${cardEnBad.length} bad)`, cardEnBad.length === 0, cardEnBad.join(','));
  const anyCardAr = cardsWithSubs.some((c) => (c.subtitles || []).some((s) => String(s.lang).startsWith('ar')));
  const anyCardDual = cardsWithSubs.some((c) => (c.subtitles || []).some((s) => /Dual \(ENG\+ARA\)/i.test(s.label || '')));
  ck('cards carry Arabic-labeled tracks', anyCardAr);
  ck('cards carry the Dual (ENG+ARA) track', anyCardDual);

  // 5) engine log evidence
  const logStr = srvLog.join('');
  const lv = logStr.match(/lang-verify: [^\n"]+/);
  console.log(`  [engine] ${lv ? lv[0] : '(no lang-verify line — set fully probed inline or cached)'}`);
} catch (e) {
  fail++;
  console.log(`  FAIL: e2e exception: ${String(e.message || e).slice(0, 200)}`);
} finally {
  srv.kill('SIGTERM');
}
console.log(`\ntask315_live_e2e: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
