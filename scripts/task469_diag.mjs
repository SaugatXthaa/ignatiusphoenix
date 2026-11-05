// Task 469 focused diagnostics (follow-up to independent_verify):
// G) raw head of a made ne track body — identify the pending shape
// H) bounded poll of the ne/dz made tracks until finished body (cap 240s), then script analysis
// I) subtitlecat-ONLY keyless mint (ne,dz) — T4's strongest proof: zero keys, rare languages
// No key material echoed.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OH = { 'content-type': 'application/json', origin: BASE };

// I) keyless mint first (independent of gemini jobs)
const q0 = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'subtitlecat',
  tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz',
});
const r0 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q0}`, { signal: AbortSignal.timeout(120000) });
const b0 = await r0.json().catch(() => ({ subtitles: [] }));
const makes0 = (b0.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
console.log(`I keyless-mint       : tracks=${(b0.subtitles || []).length} make=${makes0.length} [${makes0.map((m) => m.label).join(' | ')}]`);
for (const m of makes0) {
  const rr = await fetch(m.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
  const body = rr ? await rr.text().catch(() => '') : '';
  const lang = /dz|bhutan/i.test(m.label) ? 'dz' : 'ne';
  const cues = (body.match(/-->/g) || []).length;
  console.log(`  keyless ${lang}: http=${rr?.status} cues=${cues} head="${body.slice(0, 90).replace(/\n/g, ' ')}"`);
  if (cues > 1) {
    const ranges = { ne: [0x0900, 0x097f], dz: [0x0f00, 0x0fff] };
    const [lo, hi] = ranges[lang];
    const chars = [...body].filter((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi).length;
    const letters = [...body].filter((c) => /\p{L}/u.test(c)).length;
    const sample = (body.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi)) || '').slice(0, 70);
    console.log(`    scriptChars=${chars} ratio=${letters ? Math.round((chars / letters) * 100) : 0}% sample="${sample}"`);
  }
}

// G+H) the gemini minted ne/dz tracks — poll bounded until finished
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'ne,dz', sub_langs_primary: 'en', sub_langs_secondary: 'ne,dz',
});
const r5 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b5 = await r5.json().catch(() => ({ subtitles: [] }));
const makes = (b5.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
for (const m of makes) {
  const lang = /dz|bhutan/i.test(m.label) ? 'dz' : 'ne';
  let body = '';
  const t0 = Date.now();
  for (let i = 0; i < 14 && !body; i++) {
    const rr = await fetch(m.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    const txt = rr ? await rr.text().catch(() => '') : '';
    const cues = (txt.match(/-->/g) || []).length;
    if (rr && rr.ok && cues > 1) body = txt;
    else {
      if (i === 0) console.log(`G ${lang} raw-pending-head : http=${rr?.status} cues=${cues} head="${txt.slice(0, 140).replace(/\n/g, ' ')}"`);
      await new Promise((res) => setTimeout(res, 15000));
    }
  }
  if (!body) { console.log(`H ${lang}: STILL not finished after ${Math.round((Date.now() - t0) / 1000)}s — job lane grinding`); continue; }
  const ranges = { ne: [0x0900, 0x097f], dz: [0x0f00, 0x0fff] };
  const [lo, hi] = ranges[lang];
  const cues = (body.match(/-->/g) || []).length;
  const chars = [...body].filter((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi).length;
  const letters = [...body].filter((c) => /\p{L}/u.test(c)).length;
  const ts = [...body.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
  const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
  const sample = (body.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi)) || '').slice(0, 70);
  console.log(`H ${lang} FINISHED after ${Math.round((Date.now() - t0) / 1000)}s: cues=${cues} scriptChars=${chars} ratio=${letters ? Math.round((chars / letters) * 100) : 0}% monotonicTs=${mono} bytes=${body.length} sample="${sample}"`);
}
console.log('DONE');
