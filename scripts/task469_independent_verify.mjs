// Task 469 INDEPENDENT re-verification (fresh session, trust-nothing): live 1.9.260.
// A) tr-models openrouter+gemini: text-only, no ~/image/video/sora/tts rows, organized labels
// B) gemini fast verdict on the DEFAULT pick (expect valid, seconds)
// C) gemini fast verdict with model=gemini-3.8-flash override (the owner's contradiction case)
// D) subtitlecat keyless verdict (expect valid, fast)
// E) openrouter nemotron:free verdict (valid or honest 429 quota class)
// F) rare-language mint ne+dz -> FETCH the made tracks -> REAL-dialogue proof
//    (Devanagari / Tibetan script ratio + cue count + timestamp alignment)
// No key material echoed.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const OR_KEY = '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';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };
async function jpost(path, body, t = 90000) {
  const r = await fetch(BASE + path, { method: 'POST', headers: OH, body: JSON.stringify(body), signal: AbortSignal.timeout(t) }).catch(() => null);
  if (!r) return { status: 0, body: {} };
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
const CUT = /sora|image|video|tts|whisper|stable-diffusion|flux|veo|imagen|dall|midjourney/i;

// A) catalogs
for (const [prov, key] of [['openrouter', OR_KEY], ['gemini', GEM_KEY]]) {
  const tm = await jpost('/api/subtitles/tr-models', { provider: prov, key }, 40000);
  const rows = tm.body?.models || [];
  const bad = rows.filter((m) => String(m.id).startsWith('~') || CUT.test(String(m.id)));
  const labeled = rows.filter((m) => m.label && String(m.label).trim()).length;
  const preview = rows.filter((m) => /\(preview\)/i.test(String(m.label || ''))).length;
  console.log(`A ${prov.padEnd(11)}: ${rows.length} rows labeled=${labeled} violations=${bad.length} previewLabeled=${preview} top="${rows[0]?.id} → ${rows[0]?.label}"`);
  if (bad.length) console.log(`  VIOLATIONS: ${bad.slice(0, 5).map((m) => m.id).join(', ')}`);
}

// B) gemini default fast verdict
let t = Date.now();
const gem = await jpost('/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY }, 40000);
console.log(`B gemini-default     : ${JSON.stringify(gem.body?.result || gem).slice(0, 170)} wall=${Math.round(Date.now() - t)}ms`);

// C) gemini with the heavy 3.8-flash pick — the owner's exact contradiction scenario
t = Date.now();
const gem38 = await jpost('/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY, model: 'gemini-3.8-flash' }, 40000);
console.log(`C gemini-3.8-pick    : ${JSON.stringify(gem38.body?.result || gem38).slice(0, 170)} wall=${Math.round(Date.now() - t)}ms`);

// D) subtitlecat keyless
t = Date.now();
const sc = await jpost('/api/subtitles/test-translation', { provider: 'subtitlecat' }, 40000);
console.log(`D subtitlecat-keyless: ${JSON.stringify(sc.body?.result || sc).slice(0, 170)} wall=${Math.round(Date.now() - t)}ms`);

// E) openrouter free pick
t = Date.now();
const orr = await jpost('/api/subtitles/test-translation', { provider: 'openrouter', key: OR_KEY, model: 'nvidia/nemotron-3.5-lightning:free' }, 40000);
console.log(`E openrouter-free    : ${JSON.stringify(orr.body?.result || orr).slice(0, 170)} wall=${Math.round(Date.now() - t)}ms`);

// F) rare-language mint (ne + dz) then fetch the made tracks
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz',
});
const r5 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b5 = await r5.json().catch(() => ({ subtitles: [] }));
const makes = (b5.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
console.log(`F rare-mint          : tracks=${(b5.subtitles || []).length} make=${makes.length} [${makes.map((m) => m.label).join(' | ')}]`);
for (const m of makes) {
  const lang = /dz|bhutan/i.test(m.label) ? 'dz' : 'ne';
  let vtt = '';
  for (let i = 0; i < 4 && !vtt; i++) {
    const rr = await fetch(m.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    const body = rr ? await rr.text().catch(() => '') : '';
    if (rr && rr.ok && !/still working|pending|please try again/i.test(body.slice(0, 400))) vtt = body;
    else await new Promise((res) => setTimeout(res, 12000));
  }
  if (!vtt) { console.log(`  ${lang}: no finished body after retries`); continue; }
  const cues = (vtt.match(/-->/g) || []).length;
  const ranges = { ne: [0x0900, 0x097f], dz: [0x0f00, 0x0fff] };
  const [lo, hi] = ranges[lang];
  const chars = [...vtt].filter((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi).length;
  const letters = [...vtt].filter((c) => /\p{L}/u.test(c)).length;
  const ts = [...vtt.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
  const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
  const sample = (vtt.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi)) || '').slice(0, 60);
  console.log(`  ${lang}: cues=${cues} scriptChars=${chars} scriptRatio=${letters ? Math.round((chars / letters) * 100) : 0}% monotonicTs=${mono} sample="${sample}"`);
}
console.log('DONE');
