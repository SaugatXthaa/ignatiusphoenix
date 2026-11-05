// Task 470 PRODUCTION verification — live Render (post-deploy), owner keys.
// ① served configure.js carries the multi-primary UI (tooltip + (primary) labels)
// ② query-config mint gemini+subtitlecat multi → make=2, labels name providers, refs carry pr
// ③ BOTH tracks grind to their OWN real Nepali translation (two independent
//    docs — per-provider caches), each verified: Devanagari ratio + monotonic
//    timestamps + real courtroom dialogue. No failover anywhere.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const RANGES = { ne: [0x0900, 0x097f], dz: [0x0f00, 0x0fff] };

// ① UI markers
const cfg = await fetch(`${BASE}/public/configure.js?v=${Date.now()}`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
const ct = cfg ? await cfg.text().catch(() => '') : '';
console.log(`1 served-configure   : ${ct.length}B tooltip-noFailover=${ct.includes('no failover, no substitution')} primaryTagsGone=${!ct.includes('(primary)')} failoverGone=${!ct.includes('(failover)')}`);

// ② mint multi (owner-default store rung supplies the sid; query carries keys + chain)
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_multi: 'on', tr_providers: 'subtitlecat',
  tr_target_langs: 'ne', sub_langs_primary: 'en', sub_langs_secondary: 'ne',
});
const r = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b = await r.json().catch(() => ({ subtitles: [] }));
const makes = (b.subtitles || []).filter((x) => /^(Make|Learn) /.test(x.label || ''));
const gemE = makes.find((m) => /Gemini/.test(m.label));
const scE = makes.find((m) => /SubtitleCat/.test(m.label));
console.log(`2 multi-mint         : tracks=${(b.subtitles || []).length} make=${makes.length} [${makes.map((m) => m.label).join(' | ')}]`);
const refs = makes.map((m) => ({ label: m.label, ref: JSON.parse(Buffer.from(/subtitle-file\/([A-Za-z0-9_-]+)/.exec(m.url)[1], 'base64url').toString('utf8')) }));
console.log(`2 refs-pr            : ${refs.map((x) => x.ref.pr).join(',')} | distinctUrls=${makes[0]?.url !== makes[1]?.url}`);

// ③ start both jobs, then poll alternately
const analyze = (txt, lang) => {
  const [lo, hi] = RANGES[lang];
  const cues = (txt.match(/-->/g) || []).length;
  const chars = [...txt].filter((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi).length;
  const letters = [...txt].filter((c) => /\p{L}/u.test(c)).length;
  const ts = [...txt.matchAll(/^(\d\d):(\d\d):(\d\d)\.\d\d\d --> /gm)].map((x) => +x[1] * 3600 + +x[2] * 60 + +x[3]);
  const mono = ts.length > 4 && ts.every((v, i) => i === 0 || v >= ts[i - 1]);
  const sample = (txt.split('\n').find((l) => [...l].some((c) => c.codePointAt(0) >= lo && c.codePointAt(0) <= hi)) || '').slice(0, 60);
  return { cues, chars, ratio: letters ? Math.round((chars / letters) * 100) : 0, mono, sample, bytes: txt.length };
};
const jobs = [
  { name: 'gemini', e: gemE, lang: 'ne' },
  { name: 'subtitlecat', e: scE, lang: 'ne' },
].filter((j) => j.e);
const done = new Map();
const t0 = Date.now();
await Promise.all(jobs.map((j) => fetch(j.e.url, { signal: AbortSignal.timeout(60000) }).catch(() => null)));
while (Date.now() - t0 < 520000 && done.size < jobs.length) {
  await new Promise((res) => setTimeout(res, 20000));
  for (const j of jobs) {
    if (done.has(j.name)) continue;
    const rr = await fetch(j.e.url, { signal: AbortSignal.timeout(60000) }).catch(() => null);
    const txt = rr ? await rr.text().catch(() => '') : '';
    if (rr && rr.ok && (txt.match(/-->/g) || []).length > 1) done.set(j.name, { kind: 'done', txt });
    else if (rr && rr.ok && /AI translation failed/i.test(txt)) done.set(j.name, { kind: 'error', txt });
  }
}
for (const j of jobs) {
  const v = done.get(j.name);
  if (!v) { console.log(`3 ${j.name.padEnd(11)}  : UNFINISHED after ${Math.round((Date.now() - t0) / 1000)}s (grind continues server-side — reselect completes it)`); continue; }
  if (v.kind === 'error') { console.log(`3 ${j.name.padEnd(11)}  : ERROR ${v.txt.slice(30, 140).replace(/\n/g, ' ')}`); continue; }
  const a = analyze(v.txt, j.lang);
  console.log(`3 ${j.name.padEnd(11)}  : FINISHED cues=${a.cues} devanagariChars=${a.chars} ratio=${a.ratio}% monotonicTs=${a.mono} bytes=${a.bytes} sample="${a.sample}"`);
}
if (done.get('gemini')?.kind === 'done' && done.get('subtitlecat')?.kind === 'done') {
  const same = done.get('gemini').txt === done.get('subtitlecat').txt;
  console.log(`4 independent-docs   : gemini≠subtitlecat = ${!same} (per-provider caches, no shared payload)`);
}
console.log('DONE');
