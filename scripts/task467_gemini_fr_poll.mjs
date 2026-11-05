// Poll the pending fr xlat job to its terminal state (the ref URL is stable —
// decode it from a fresh /subtitles call since the token lives in the mint).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM_KEY,
  tr_target_langs: 'fr', sub_langs_primary: 'en', sub_langs_secondary: 'fr',
});
const r1 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b1 = await r1.json().catch(() => ({ subtitles: [] }));
const fr = (b1.subtitles || []).find((t) => t.lang === 'fr' && /^Make /.test(t.label || ''));
if (!fr) { console.log('NO FR ENTRY'); process.exit(0); }

for (let i = 1; i <= 10; i++) {
  await sleep(15000);
  const r = await fetch(fr.url, { signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (!r) { console.log(`poll ${i}: fetch fail`); continue; }
  const body = await r.text().catch(() => '');
  const isVtt = /^\s*WEBVTT/i.test(body);
  const pending = /translation in progress/i.test(body);
  console.log(`poll ${i}: status=${r.status} bytes=${body.length} vtt=${isVtt} pending=${pending}`);
  if (isVtt && !pending) {
    const text = body.replace(/^WEBVTT.*$/im, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const frHits = ['le', 'la', 'les', 'et', 'est', 'pas', 'vous', 'je', 'il', 'une', 'des', 'pour', 'dans', 'que', 'qui', 'mais', 'avec', 'sur', 'nous'].filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text)).length;
    console.log(`   sample="${text.slice(0, 120)}" frenchHits=${frHits}`);
    break;
  }
  if (!isVtt && !pending && body.length > 0) { console.log('   head:', body.slice(0, 220)); break; }
}
