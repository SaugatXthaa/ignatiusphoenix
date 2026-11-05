// Task 470 prod retry: wait out the RPM window, reselect the gemini-ne track —
// it must grind to ITS OWN real Nepali (no substitution ever).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_multi: 'on', tr_providers: 'subtitlecat',
  tr_target_langs: 'ne', sub_langs_primary: 'en', sub_langs_secondary: 'ne',
});
const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b = await r.json().catch(() => ({ subtitles: [] }));
const gemE = (b.subtitles || []).find((x) => /Gemini/.test(x.label || ''));
if (!gemE) { console.log('mint: gemini entry missing'); process.exit(1); }
console.log('gemini-ne track re-acquired (error cooldown may ride 60s)');
await new Promise((res) => setTimeout(res, 70000));
const t0 = Date.now();
let fin = null;
while (Date.now() - t0 < 420000 && !fin) {
  const rr = await fetch(gemE.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
  const txt = rr ? await rr.text().catch(() => '') : '';
  const cues = (txt.match(/-->/g) || []).length;
  if (rr && rr.ok && cues > 1) { fin = { kind: 'done', txt }; break; }
  if (rr && rr.ok && /AI translation failed/i.test(txt)) { fin = { kind: 'error', txt }; break; }
  await new Promise((res) => setTimeout(res, 20000));
}
if (!fin) { console.log(`gemini-ne: STILL UNFINISHED after ${Math.round((Date.now() - t0) / 1000)}s`); process.exit(0); }
if (fin.kind === 'error') { console.log(`gemini-ne: ERROR again: ${fin.txt.slice(30, 150).replace(/\n/g, ' ')}`); process.exit(0); }
const txt = fin.txt;
const chars = [...txt].filter((c) => c.codePointAt(0) >= 0x0900 && c.codePointAt(0) <= 0x097f).length;
const letters = [...txt].filter((c) => /\p{L}/u.test(c)).length;
const ts = [...txt.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
const sample = (txt.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= 0x0900 && c.codePointAt(0) <= 0x097f)) || '').slice(0, 60);
console.log(`gemini-ne FINISHED ${Math.round((Date.now() - t0) / 1000)}s: cues=${(txt.match(/-->/g) || []).length} devanagariChars=${chars} ratio=${letters ? Math.round((chars / letters) * 100) : 0}% monotonicTs=${mono} bytes=${txt.length} sample="${sample}"`);
console.log('DONE');
