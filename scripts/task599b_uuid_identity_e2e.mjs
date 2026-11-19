// Task 599b — the UUID identity path on prod: /<uuid>/subtitles/... resolves
// the ACCOUNT's own config (rehydrate from the durable DB). Tests:
//   1. re-save the throwaway (fresh tr + langs + dual; fake keyed-sub keys)
//   2. /<uuid>/subtitles → Make (AI) entries MINT on the real identity path
//   3. xlat poll loop (gemini keyed lane from Render egress)
//   4. /<uuid>/stream card attach under the identity
//   5. purge (retry until it truly deletes)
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
    try { body = JSON.parse(text); } catch { body = text.slice(0, 240); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    console.log(`\n== ${label} -> HTTP ${res.status} ${url.slice(0, 80)}`);
    if (dbg.subsDebug) console.log('   debug:', dbg.subsDebug.slice(0, 400));
    return { status: res.status, body, dbg };
  } finally { clearTimeout(t); }
};

// 1. ensure the throwaway exists with the tr config (uuid fixed from run a)
const uuid = '3aab51d7-2d08-4494-9328-348e14013f46';
const save = await j('re-save throwaway (uuid form)', '/api/config/update', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    uuid,
    password: PASSWORD,
    config: {
      sub_langs_primary: 'en',
      sub_langs_secondary: 'ta,es',
      sub_dual: 'on',
      subsource_api_key: 'fake-key-task599-a',
      tr_enabled: 'on',
      tr_provider: GEM ? 'gemini' : 'googletranslate',
      ...(GEM ? { tr_gemini_api_key: GEM } : {}),
      tr_target_langs: 'ta,hi',
      sync_id: 'u' + uuid.replace(/-/g, ''),
    },
  }),
}, 30000);
if (save.status !== 200) {
  console.log('   update failed — trying save (create) instead…');
  const s2 = await j('create throwaway again', '/api/config/save', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ta,es', sub_dual: 'on', tr_enabled: 'on', tr_provider: GEM ? 'gemini' : 'googletranslate', ...(GEM ? { tr_gemini_api_key: GEM } : {}), tr_target_langs: 'ta,hi' } }),
  }, 30000);
  if (!s2.body?.userUUID) { console.log('CANNOT ESTABLISH THROWAWAY — aborting'); process.exit(1); }
  process.exit(0); // caller reruns with the new uuid
}

// 2. uuid identity path — Make entries
const dog = await j('Dog Stars UUID identity', `/${uuid}/subtitles/movie/tmdb:1384216.json`);
const subs = Array.isArray(dog.body?.subtitles) ? dog.body.subtitles : [];
const make = subs.filter(s => /AI/.test(s.label || ''));
const langs = {};
for (const s of subs) langs[s.lang] = (langs[s.lang] || 0) + 1;
console.log(`   tracks=${subs.length} dual=${subs.filter(s => s.dual).length} langs=`, JSON.stringify(langs));
console.log(`   Make(AI): ${make.length}`, make.slice(0, 4).map(s => `${s.lang}|${s.label}`));

// 3. xlat poll loop (the real user flow: select → loading → reselect)
if (make.length) {
  console.log(`\n== xlat poll: ${make[0].label}`);
  for (let round = 1; round <= 4; round++) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await fetch(make[0].url, { signal: ctrl.signal });
      const text = await res.text();
      const cues = (text.match(/-->/g) || []).length;
      const isLoad = /in progress/.test(text) && cues <= 1;
      const isErr = /translation failed/i.test(text);
      console.log(`   poll${round}: HTTP${res.status} ${text.length}B cues=${cues} ${isLoad ? 'LOADING' : isErr ? 'ERROR-CUE' : 'TRANSLATED'}`);
      if (!isLoad) {
        const lines = text.split('\n').filter(l => l.trim() && !l.includes('-->') && !/^\d+$/.test(l.trim())).slice(0, 6);
        console.log('   sample:', lines.slice(0, 3).join(' | ').slice(0, 260));
        break;
      }
      if (round < 4) await new Promise(r => setTimeout(r, 70000));
    } catch (e) { console.log(`   poll${round} FAIL: ${e.message}`); }
    finally { clearTimeout(to); }
  }
}

// 4. card attach under the identity
const st = await j('Dog Stars /stream UUID identity', `/${uuid}/stream/movie/tmdb:1384216.json`, {}, 90000);
const streams = Array.isArray(st.body?.streams) ? st.body.streams : [];
const provUrls = streams.flatMap(s => (s.subtitles || [])).filter(x => String(x.url || '').includes('/subtitle-file/'));
console.log(`   cards=${streams.length} withSubs=${streams.filter(s => s.subtitles?.length).length} providerSubUrls=${provUrls.length} providerLangs=${new Set(provUrls.map(x => x.lang)).size}`);

// 5. purge (up to 3 tries)
for (let i = 1; i <= 3; i++) {
  const del = await j(`purge throwaway try${i}`, `/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000);
  if (del.status === 200) { console.log('   PURGED'); break; }
  await new Promise(r => setTimeout(r, 8000));
}
