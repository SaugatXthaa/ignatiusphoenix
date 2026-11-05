// T4 cold-cache full-file keyless proof: subtitlecat lane, target=si (Sinhala, never translated
// for this title -> cache cold by construction), bounded grind. Plus served-configure.js markers.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';

// served UI markers (T1/T4 UI surface)
const cfg = await fetch(`${BASE}/public/configure.js?v=${Date.now()}`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
const ct = cfg ? await cfg.text().catch(() => '') : '';
console.log(`UI served-configure : ${ct.length}B subtitlecat=${/subtitlecat/i.test(ct)} humanizer=${/humanizeModelLabel|GPT 6 Luna|Nemotron/.test(ct)} liteDefault=${/gemini-3\.1-flash-lite/.test(ct)} labeledOptions=${/trModelLabel|data-model-label|label:/.test(ct)}`);

// mint si keyless
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'subtitlecat',
  tr_target_langs: 'si', sub_langs_primary: 'en', sub_langs_secondary: 'si',
});
const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b = await r.json().catch(() => ({ subtitles: [] }));
const makes = (b.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
console.log(`keyless-si mint     : tracks=${(b.subtitles || []).length} make=${makes.length} [${makes.map((m) => m.label).join(' | ')}]`);
const m0 = makes[0];
if (m0) {
  const t0 = Date.now();
  let done = false, lastHead = '';
  while (Date.now() - t0 < 440000 && !done) {
    const rr = await fetch(m0.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    const txt = rr ? await rr.text().catch(() => '') : '';
    const cues = (txt.match(/-->/g) || []).length;
    if (rr && rr.ok && cues > 1) {
      const chars = [...txt].filter((c) => c.codePointAt(0) >= 0x0d80 && c.codePointAt(0) <= 0x0dff).length;
      const letters = [...txt].filter((c) => /\p{L}/u.test(c)).length;
      const ts = [...txt.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
      const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
      const sample = (txt.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= 0x0d80 && c.codePointAt(0) <= 0x0dff)) || '').slice(0, 70);
      console.log(`keyless-si FINISHED ${Math.round((Date.now() - t0) / 1000)}s: cues=${cues} sinhalaChars=${chars} ratio=${letters ? Math.round((chars / letters) * 100) : 0}% monotonicTs=${mono} bytes=${txt.length} sample="${sample}"`);
      done = true;
    } else { lastHead = txt.slice(0, 80).replace(/\n/g, ' '); await new Promise((res) => setTimeout(res, 25000)); }
  }
  if (!done) console.log(`keyless-si UNFINISHED after 440s (grind continues server-side; last: "${lastHead}") — one-cue keyless verdict already proven (D: valid 1267ms)`);
}
console.log('DONE');
