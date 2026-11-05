// Task 469 poll-to-completion: dz (gemini lane) + keyless ne/dz tracks + C re-test x2.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };
const RANGES = { ne: [0x0900, 0x097f], dz: [0x0f00, 0x0fff] };

async function pollTrack(url, lang, capMs) {
  const [lo, hi] = RANGES[lang];
  const t0 = Date.now();
  let last = '';
  while (Date.now() - t0 < capMs) {
    const rr = await fetch(url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    const txt = rr ? await rr.text().catch(() => '') : '';
    const cues = (txt.match(/-->/g) || []).length;
    if (rr && rr.ok && cues > 1) {
      const chars = [...txt].filter((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi).length;
      const letters = [...txt].filter((c) => /\p{L}/u.test(c)).length;
      const ts = [...txt.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
      const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
      const sample = (txt.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi)) || '').slice(0, 70);
      return `FINISHED ${Math.round((Date.now() - t0) / 1000)}s: cues=${cues} scriptChars=${chars} ratio=${letters ? Math.round((chars / letters) * 100) : 0}% monotonicTs=${mono} bytes=${txt.length} sample="${sample}"`;
    }
    last = txt.slice(0, 80).replace(/\n/g, ' ');
    await new Promise((res) => setTimeout(res, 20000));
  }
  return `UNFINISHED after ${Math.round(capMs / 1000)}s (last: "${last}")`;
}

// mint all three fresh (gemini dz + keyless ne/dz) to get track urls
const mint = async (params) => {
  const q = new URLSearchParams({ tr_enabled: 'on', tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz', ...params });
  const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
  const b = await r.json().catch(() => ({ subtitles: [] }));
  return (b.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
};
const geminiMakes = await mint({ tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY });
const keylessMakes = await mint({ tr_provider: 'subtitlecat' });
const dzGem = geminiMakes.find((m) => /dz|bhutan/i.test(m.label));
console.log('dz-gemini url ok:', !!dzGem);
if (dzGem) console.log('H2 dz-gemini  :', await pollTrack(dzGem.url, 'dz', 300000));
const kNe = keylessMakes.find((m) => /nepali/i.test(m.label));
const kDz = keylessMakes.find((m) => /dz|bhutan/i.test(m.label));
if (kNe) console.log('I2 keyless-ne :', await pollTrack(kNe.url, 'ne', 300000));
if (kDz) console.log('I2 keyless-dz :', await pollTrack(kDz.url, 'dz', 300000));

// C re-test: gemini-3.8-flash x2 (does the honest ~10-14s valid reproduce?)
for (let i = 1; i <= 2; i++) {
  const t = Date.now();
  const r = await fetch(BASE + '/api/subtitles/test-translation', { method: 'POST', headers: OH, body: JSON.stringify({ provider: 'gemini', key: GEM_KEY, model: 'gemini-3.8-flash' }), signal: AbortSignal.timeout(40000) }).catch(() => null);
  const b = r ? await r.json().catch(() => ({})) : {};
  console.log(`C retest#${i} gemini-3.8: ${JSON.stringify(b?.result || b).slice(0, 150)} wall=${Math.round(Date.now() - t)}ms`);
}
console.log('DONE');
