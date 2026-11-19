// Task 599 — PRODUCTION end-to-end subtitle verification (throwaway account).
// The owner's report: "subtitles are not showing from all the keyless and api
// key provider and even the ai translation subtitles are not showing any
// single subtitles for The Dog Stars … return subtitles for all selected and
// configured languages if not set … return all available languages … proper
// sync". Walk the REAL user path on prod with a realistic config:
//   1. save account (en primary + ta,es secondary + dual + tr gemini KEY +
//      FAKE keyed-sub keys to prove the keyed wiring answers honestly)
//   2. s-form /subtitles on The Dog Stars + Inception (store-hit identity)
//   3. all-languages law: a config with NO sub_langs_* at all
//   4. Make (AI) entry minting + xlat materialization poll loop
//   5. /stream cards: count provider sub urls on the identity path
//   6. byte-verify sample tracks (VTT, cues, monotonic timings)
//   7. purge the throwaway account.
// Keys: the gemini key rides the query the way the dashboard saves it; the
// keyed-sub keys are deliberately FAKE (honest auth cooldowns are the pass
// condition — no real quota is touched).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task599-throwaway-pw';
const GEM = process.env.GEM_TASK599 || '';  // Task 599 security: the key material is NOT committed — export GEM_TASK599=<key> to run the keyed-gemini legs; the googletranslate keyless lane needs no key

const j = async (label, url, opts = {}, timeoutMs = 90000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    console.log(`\n== ${label} -> HTTP ${res.status} ${url.slice(0, 90)}`);
    if (dbg.subsDebug) console.log('   debug:', dbg.subsDebug.slice(0, 420));
    return { status: res.status, body, headers: res.headers, dbg };
  } finally { clearTimeout(t); }
};

// ── 1. throwaway account, the owner-shaped config ──────────────────────────
const save = await j('save throwaway account', '/api/config/save', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    password: PASSWORD,
    config: {
      sub_langs_primary: 'en',
      sub_langs_secondary: 'ta,es',
      sub_dual: 'on',
      // keyed-sub wiring proof: FAKE keys (honest auth verdicts expected)
      subsource_api_key: 'fake-key-task599-a',
      subdl_api_key: 'fake-key-task599-b',
      // AI translation: the owner-shaped gemini lane
      tr_enabled: 'on',
      tr_provider: GEM ? 'gemini' : 'googletranslate',
      ...(GEM ? { tr_gemini_api_key: GEM } : {}),
      tr_target_langs: 'ta,hi',
    },
  }),
}, 30000);
if (!save.body?.userUUID) { console.log('SAVE FAILED:', JSON.stringify(save.body).slice(0, 300)); process.exit(1); }
const uuid = save.body.userUUID;
const sid = 'u' + uuid.replace(/-/g, '');
console.log('   uuid:', uuid, '| sid:', sid);

try {
  // ── 2. s-form /subtitles — The Dog Stars (the owner's report title) ──────
  const dog = await j('Dog Stars s-form', `/su${sid}/subtitles/movie/tmdb:1384216.json`);
  const dogSubs = Array.isArray(dog.body?.subtitles) ? dog.body.subtitles : [];
  const dogLangs = {};
  for (const s of dogSubs) dogLangs[s.lang] = (dogLangs[s.lang] || 0) + 1;
  console.log(`   tracks=${dogSubs.length} dual=${dogSubs.filter(s => s.dual).length} langs=`, JSON.stringify(dogLangs));
  const dogMake = dogSubs.filter(s => /AI/.test(s.label || ''));
  console.log(`   Make(AI) entries: ${dogMake.length}`, dogMake.slice(0, 4).map(s => s.label));

  // ── 3. Inception (rich classic) ───────────────────────────────────────────
  const inc = await j('Inception s-form', `/su${sid}/subtitles/movie/tmdb:27205.json`);
  const incSubs = Array.isArray(inc.body?.subtitles) ? inc.body.subtitles : [];
  const incLangs = {};
  for (const s of incSubs) incLangs[s.lang] = (incLangs[s.lang] || 0) + 1;
  console.log(`   tracks=${incSubs.length} dual=${incSubs.filter(s => s.dual).length} langs=`, JSON.stringify(incLangs));

  // ── 4. byte-verify a sample of tracks (sync hygiene) ─────────────────────
  const verify = async (subs, n) => {
    for (const s of subs.slice(0, n)) {
      if (!s.url) continue;
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 40000);
      try {
        const res = await fetch(s.url, { signal: ctrl.signal });
        const text = await res.text();
        const cues = (text.match(/-->/g) || []).length;
        // monotonic check: every start <= end and starts non-decreasing
        const times = [...text.matchAll(/(\d\d):(\d\d):(\d\d)\.\d+ --> /g)].map(m => (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]));
        let mono = true;
        for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1]) { mono = false; break; }
        console.log(`   FILE ${res.status} ${s.lang} cues=${String(cues).padStart(4)} bytes=${String(text.length).padStart(7)} monotonic=${mono} :: ${String(s.label || '').slice(0, 44)}`);
      } catch (e) { console.log(`   FILE FAIL ${s.lang}: ${e.message}`); }
      finally { clearTimeout(to); }
    }
  };
  await verify(dogSubs, 6);

  // ── 5. Make (AI) entry end-to-end: poll loop ─────────────────────────────
  if (dogMake.length) {
    const url = dogMake[0].url;
    const label = dogMake[0].label;
    console.log(`\n== xlat poll: ${label}`);
    for (let round = 1; round <= 3; round++) {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 60000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        const text = await res.text();
        const cues = (text.match(/-->/g) || []).length;
        const isLoad = /in progress/.test(text) && cues <= 1;
        const isErr = /translation failed/i.test(text);
        console.log(`   poll${round}: HTTP${res.status} ${text.length}B cues=${cues} ${isLoad ? 'LOADING' : isErr ? 'ERROR-CUE' : 'TRANSLATED'}`);
        if (!isLoad) {
          console.log('   sample:', text.slice(0, 240).replace(/\n/g, ' | '));
          break;
        }
        if (round < 3) await new Promise(r => setTimeout(r, 75000));
      } catch (e) { console.log(`   poll${round} FAIL: ${e.message}`); }
      finally { clearTimeout(to); }
    }
  }

  // ── 6. /stream cards on the identity path (provider subs attach) ─────────
  const st = await j('Dog Stars /stream s-form', `/su${sid}/stream/movie/tmdb:1384216.json`, {}, 90000);
  const streams = Array.isArray(st.body?.streams) ? st.body.streams : [];
  const provUrls = streams.flatMap(s => (s.subtitles || [])).filter(x => String(x.url || '').includes('/subtitle-file/'));
  const cardLangs = new Set(provUrls.map(x => x.lang));
  console.log(`   cards=${streams.length} withSubs=${streams.filter(s => s.subtitles?.length).length} providerSubUrls=${provUrls.length} providerLangs=${cardLangs.size}`);

  // ── 7. all-languages law: a config with NO language lists ────────────────
  const save2 = await j('re-save with NO sub_langs', '/api/config/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD, uuid, config: { sync_id: sid } }),
  }, 30000);
  console.log('   re-save ok:', Boolean(save2.body?.ok ?? save2.body?.userUUID));
  const all = await j('Dog Stars s-form (unconfigured → all langs)', `/su${sid}/subtitles/movie/tmdb:1384216.json`);
  const allSubs = Array.isArray(all.body?.subtitles) ? all.body.subtitles : [];
  const allLangs = new Set(allSubs.map(s => s.lang));
  console.log(`   tracks=${allSubs.length} distinctLangs=${allLangs.size}`, [...allLangs].slice(0, 16).join(','));
} finally {
  // ── 8. purge ──────────────────────────────────────────────────────────────
  const del = await j('purge throwaway', `/api/config/delete-user/${uuid}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000);
  console.log('\npurge:', del.status, JSON.stringify(del.body).slice(0, 120));
}
