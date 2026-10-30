// Task 315 PROD battery — the user's exact report re-verified on production.
import fs from 'fs';
const PROD = 'https://ignatiusphoenix-r82q.onrender.com';
const ID = 'tt37287335';
const Q = 'sub_langs_primary=en&sub_langs_secondary=ar&sub_dual=on';
const out = { checks: [], notes: [] };
const note = (s) => { out.notes.push(String(s).slice(0, 400)); fs.writeFileSync('/tmp/task315_prod.json', JSON.stringify(out, null, 2)); };
const ck = (name, ok, extra = '') => { out.checks.push({ name, ok, extra: String(extra).slice(0, 120) }); fs.writeFileSync('/tmp/task315_prod.json', JSON.stringify(out, null, 2)); };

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

try {
  // 1. default-config /subtitles (en-only) — the user's exact default view
  const t0 = Date.now();
  const s1 = await (await fetch(`${PROD}/subtitles/movie/${ID}.json`, { signal: AbortSignal.timeout(150000) })).json();
  const t1 = s1.subtitles || [];
  ck(`[1] /subtitles default answers ${t1.length} tracks`, t1.length > 0, `${((Date.now() - t0) / 1000).toFixed(1)}s`);
  const langDist = {};
  for (const t of t1) { const k = String(t.lang); langDist[k] = (langDist[k] || 0) + 1; }
  note(`default lang distribution: ${JSON.stringify(langDist)}`);
  const arTracks = t1.filter((t) => String(t.lang).startsWith('ar'));
  ck(`[2] Arabic tracks under their REAL name (relabel-ships doctrine)`, arTracks.length > 0, `${arTracks.length}: ${arTracks.slice(0, 2).map((t) => t.label).join(' | ')}`);

  // 2. FULL content sweep — no 'en' track may carry non-Latin content
  const enTracks = t1.filter((t) => String(t.lang) === 'en');
  const CONC = 8; const queue = enTracks.map((t, i) => ({ t, i })); const verdicts = [];
  const worker = async () => {
    while (queue.length) {
      const { t, i } = queue.shift();
      try {
        const r = await fetch(t.url, { signal: AbortSignal.timeout(25000) });
        const txt = await r.text();
        const script = detect(txt.slice(0, 16384)) || detect(txt.slice(Math.floor(txt.length * 0.3), Math.floor(txt.length * 0.3) + 16384));
        verdicts.push({ i, script, status: r.status });
      } catch (e) { verdicts.push({ i, err: String(e.message).slice(0, 40) }); }
      if (verdicts.length % 40 === 0) note(`sweep progress ${verdicts.length}/${enTracks.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONC }, worker));
  const bad = verdicts.filter((v) => v.script && v.script !== 'latin');
  const non200 = verdicts.filter((v) => v.status && v.status !== 200);
  ck(`[3] FULL sweep: 0 English-labeled tracks with non-Latin content (${verdicts.filter((v) => v.script).length} script-verdicts, ${bad.length} bad)`, bad.length === 0, bad.slice(0, 3).map((v) => v.script).join(','));
  ck(`[4] sweep: 0 non-200 track fetches (${non200.length})`, non200.length === 0, non200.slice(0, 3).map((v) => v.status).join(','));
  // Arabic tracks must BE Arabic
  const arCheck = arTracks.slice(0, 5);
  let arBad = 0;
  for (const t of arCheck) {
    try { const txt = await (await fetch(t.url, { signal: AbortSignal.timeout(25000) })).text(); const sc = detect(txt.slice(0, 16384)); if (sc !== 'ar') arBad++; }
    catch { arBad++; }
  }
  ck(`[5] sampled Arabic-labeled tracks ARE Arabic (${arCheck.length} checked, ${arBad} bad)`, arBad === 0);

  // 3. configured /subtitles (en+ar+dual): dual listed + materializes
  const s2 = await (await fetch(`${PROD}/subtitles/movie/${ID}.json?${Q}`, { signal: AbortSignal.timeout(150000) })).json();
  const t2 = s2.subtitles || [];
  const dual = t2.find((t) => /Dual \(ENG\+ARA\)/i.test(t.label || ''));
  ck(`[6] configured run: ${t2.length} tracks, Dual (ENG+ARA) listed`, t2.length > 0 && Boolean(dual), dual ? dual.label : 'MISSING');
  if (dual) {
    const dtxt = await (await fetch(dual.url, { signal: AbortSignal.timeout(60000) })).text();
    const latinWords = (dtxt.replace(/<[^>]+>/g, ' ').match(/[A-Za-z']+/g) || []).filter((w) => w.length >= 2).length;
    ck(`[7] dual materializes ${dtxt.length}B with English primary + Arabic secondary + ›`, dtxt.length > 2000 && latinWords > 200 && /[\u0600-\u06ff]/.test(dtxt) && dtxt.includes('\u203a'), `${latinWords} latin words`);
  }
} catch (e) { ck('battery exception', false, String(e.message || e).slice(0, 120)); }
const pass = out.checks.filter((c) => c.ok).length;
note(`PROD BATTERY: ${pass}/${out.checks.length} PASS`);
console.log('EXIT_OK');
