// Gemini job-lane e2e on prod: mint Make entries with the gemini key (query
// config), GET the de Make URL, poll up to ~110s, report what the job yields.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'fr', sub_langs_primary: 'en', sub_langs_secondary: 'fr',
});
const r1 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b1 = await r1.json().catch(() => ({ subtitles: [] }));
const makes = (b1.subtitles || []).filter((t) => /^(Make|Learn) /.test(t.label || ''));
console.log('make entries:', makes.length, makes.map((m) => m.label).join(' | '));
const de = makes.find((m) => m.lang === 'fr');
if (!de) { console.log('NO FR ENTRY'); process.exit(0); }

for (let i = 1; i <= 8; i++) {
  await sleep(15000);
  const r = await fetch(de.url, { signal: AbortSignal.timeout(30000) }).catch((e) => null);
  if (!r) { console.log(`poll ${i}: fetch fail`); continue; }
  const cc = r.headers.get('cache-control') || '';
  const body = await r.text().catch(() => '');
  const isVtt = /^\s*WEBVTT/i.test(body);
  console.log(`poll ${i}: status=${r.status} cc="${cc}" bytes=${body.length} vtt=${isVtt}`);
  if (isVtt) {
    const text = body.replace(/^WEBVTT.*$/im, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const ger = ['und', 'die', 'das', 'nicht', 'ist', 'ich', 'sie', 'hier', 'aber', 'für', 'mit', 'haben', 'sind'].filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text)).length;
    console.log(`   sample="${text.slice(0, 110)}" germanHits=${ger}`);
    break;
  }
  if (!/pending|no-store|max-age=0/i.test(cc) && body.length > 500 && !isVtt) {
    console.log('   non-VTT non-pending body head:', body.slice(0, 200));
    break;
  }
}
