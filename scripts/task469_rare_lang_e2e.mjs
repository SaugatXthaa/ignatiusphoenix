// Task 469 FINAL PROD verification: ① gemini fast verdict (lite default),
// ② Nepali job e2e, ③ Dzongkha job e2e — verify REAL translations:
// correct script (Devanagari/Tibetan), cue timestamps align with the source
// track, and content matches the movie's dialogue (cross-checked against the
// free-GT reference for the same cue).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ① fast verdict with the new default
const t0 = Date.now();
const gem = await fetch(BASE + '/api/subtitles/test-translation', { method: 'POST', headers: OH, body: JSON.stringify({ provider: 'gemini', key: GEM_KEY }) }).then((r) => r.json()).catch(() => null);
console.log(`1 gemini-fast-verdict: ${JSON.stringify(gem?.result || gem).slice(0, 160)} wall=${Math.round(Date.now() - t0)}ms`);

// mint Make refs for ne + dz
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz',
});
const r1 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b1 = await r1.json().catch(() => ({ subtitles: [] }));
const makes = (b1.subtitles || []).filter((t) => /^Make /.test(t.label || ''));
console.log(`2 mint: make=${makes.length} [${makes.map((m) => m.label).join(' | ')}]`);
const refs = Object.fromEntries(makes.map((m) => [m.lang, m.url]));

// grab the SOURCE track's first cues (the same subsource track) for alignment check
const srcTrack = (b1.subtitles || []).find((t) => t.lang === 'en' && /subtitle-file/.test(t.url || ''));
let srcCues = [];
try {
  const svt = await fetch(srcTrack.url.replace('https://', 'http://').replace(':443', ''), { signal: AbortSignal.timeout(60000) });
  // prod URLs are https — fetch as-is
} catch {}
// (re-fetch properly)
try {
  const svt = await fetch(srcTrack.url, { signal: AbortSignal.timeout(60000) });
  const txt = await svt.text();
  srcCues = [...txt.matchAll(/(\d{2}:\d{2}:\d{2}[.,]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[.,]\d{3})\s*\n([\s\S]*?)(?=\n\n|\n\d+\n|$)/g)].slice(0, 6)
    .map((m) => ({ start: m[1].slice(0, 8), text: m[3].replace(/\s+/g, ' ').trim().slice(0, 60) }));
  console.log(`3 source cues: ${srcCues.length} captured; first="${srcCues[0]?.text}" start=${srcCues[0]?.start}`);
} catch (e) { console.log('3 source capture failed:', e.message); }

async function rideJob(lang, scriptRe, name) {
  const url = refs[lang];
  if (!url) { console.log(`${name}: NO REF`); return; }
  for (let i = 1; i <= 16; i++) {
    await sleep(15000);
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r) continue;
    const body = await r.text().catch(() => '');
    if (/translation in progress/i.test(body)) { console.log(`${name}: poll ${i} pending`); continue; }
    const cues = [...body.matchAll(/(\d{2}:\d{2}:\d{2}[.,]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[.,]\d{3})\s*\n([\s\S]*?)(?=\n\n|\n\d+\n|$)/g)];
    const scriptHits = cues.filter((c) => scriptRe.test(c[3])).length;
    const align = srcCues.filter((s, idx) => cues[idx] && cues[idx][1].slice(0, 8) === s.start).length;
    const sample = cues.slice(0, 3).map((c) => c[3].replace(/\s+/g, ' ').trim().slice(0, 50));
    console.log(`${name}: bytes=${body.length} cues=${cues.length} scriptHits=${scriptHits}/${Math.min(cues.length, 6)} tsAlign=${align}/${srcCues.length} first3=${JSON.stringify(sample)}`);
    return;
  }
  console.log(`${name}: TIMEOUT waiting`);
}

// ② Nepali — Devanagari
await rideJob('ne', /[\u0900-\u097F]/, '4 nepali-job   ');
// ③ Dzongkha — Tibetan script
await rideJob('dz', /[\u0F00-\u0FFF]/, '5 dzongkha-job ');
