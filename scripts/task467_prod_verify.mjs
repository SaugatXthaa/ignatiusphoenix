// Task 467/S7 PRODUCTION verification — owner keys, user path, against live Render 1.9.258.
// Checks: (1) wyzie real-time verdict, (2) openrouter verdict+real translation,
// (3) gemini verdict (honest class), (4) Make-entry minting on prod,
// (5) FULL translation job e2e (Make URL → pending → translated VTT, verify language),
// (6) per-provider model catalog via tr-models, (7) keyless layers probe.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const OR_KEY = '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';
const GEM_KEY = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const WYZIE_KEY = 'wyzie-tp27lyf2kbnr2u16bpyl1pmpdo3zf4jf';
const OH = { 'content-type': 'application/json', origin: BASE };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jpost(path, body, t = 90000) {
  const r = await fetch(BASE + path, { method: 'POST', headers: OH, body: JSON.stringify(body), signal: AbortSignal.timeout(t) }).catch((e) => null);
  if (!r) return { fetchFail: true };
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

// 1) wyzie real-time verdict (S1)
const wy = await jpost('/api/subtitles/test-keys', { wyzie: WYZIE_KEY });
console.log('1 wyzie-verdict  :', JSON.stringify(wy.body?.results?.wyzie || wy).slice(0, 200));

// 2) openrouter verdict + real translation through the prod adapter (S2/S3)
const orr = await jpost('/api/subtitles/test-translation', { provider: 'openrouter', key: OR_KEY, model: 'nvidia/nemotron-3.5-lightning:free' });
console.log('2 openrouter-verdict:', JSON.stringify(orr.body?.result || orr).slice(0, 220));

// 3) gemini verdict — honest class (Task 466: 429 RPD-after-auth = quota)
const gem = await jpost('/api/subtitles/test-translation', { provider: 'gemini', key: GEM_KEY });
console.log('3 gemini-verdict :', JSON.stringify(gem.body?.result || gem).slice(0, 220));

// 4) tr-models live catalog through the owner key (S6)
const tm = await jpost('/api/subtitles/tr-models', { provider: 'openrouter', key: OR_KEY }, 60000);
const models = tm.body?.models || tm.body?.catalog || [];
console.log('4 tr-models      :', `status=${tm.status} count=${models.length}`, 'first3=', models.slice(0, 3).map((m) => m.id || m).join(','));

// 5) Make-entry minting on prod (S2 user path)
const q = new URLSearchParams({
  tr_enabled: 'on', tr_provider: 'openrouter', tr_openrouter_api_key: OR_KEY,
  tr_target_langs: 'de,fr', sub_langs_primary: 'en', sub_langs_secondary: 'de,fr',
  tr_model_openrouter: 'nvidia/nemotron-3.5-lightning:free',
});
const r5 = await fetch(`${BASE}/subtitles/movie/tt0111161.json?${q}`, { signal: AbortSignal.timeout(120000) });
const b5 = await r5.json().catch(() => ({ subtitles: [] }));
const subs = b5.subtitles || [];
const makes = subs.filter((t) => /^(Make|Learn) /.test(t.label || ''));
console.log('5 prod-make-mint :', `status=${r5.status} tracks=${subs.length} make=${makes.length} hdr=${(r5.headers.get('x-phoenix-subs-debug') || '').match(/make=\d+/)?.[0] || 'none'}`);
makes.forEach((m) => console.log('   -', m.label));

// 6) FULL translation job e2e — GET the German Make URL, wait out the job, verify VTT + language.
const deMake = makes.find((m) => m.lang === 'de');
if (!deMake) { console.log('6 job-e2e        : SKIPPED (no de Make entry)'); }
else {
  let vtt = '', pending = false;
  for (let i = 0; i < 14; i++) {
    const r = await fetch(deMake.url, { signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r) { await sleep(15000); continue; }
    vtt = await r.text().catch(() => '');
    if (/^\s*WEBVTT/i.test(vtt) && vtt.length > 200 && !/translating|pending/i.test(r.headers.get('cache-control') || '')) {
      pending = false; break;
    }
    pending = true; await sleep(15000);
  }
  const text = vtt.replace(/^WEBVTT.*$/im, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const germanHits = ['hallo', 'welt', 'nicht', 'ist', 'der', 'die', 'das', 'und', 'ich', 'du', 'er', 'sie', 'es', 'ein', 'eine', 'für', 'mit', 'auf', 'was', 'warum', 'jetzt', 'hier', 'man', 'wenn', 'aber', 'sind', 'haben'].filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
  const englishHits = ['the', 'and', 'you', 'that', 'was', 'with', 'have', 'this'].filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));
  console.log('6 job-e2e        :', `bytes=${vtt.length} pendingSeen=${pending} germanHits=${germanHits.length} englishLeaks=${englishHits.length} sample="${text.slice(0, 120)}"`);
}

// 7) keyless layers probe (S5)
const kl = await jpost('/api/subtitles/test-keyless', {}, 90000);
console.log('7 keyless-probe  :', JSON.stringify(kl.body).slice(0, 320));
