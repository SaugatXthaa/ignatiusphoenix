// Task 599c — focused xlat diagnosis: recreate the throwaway, mint, poll with
// X-Subtitle-Error header capture on EVERY poll, then purge.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task599-throwaway-pw';
const GEM = String(process.env.GEM_TASK599 || '').trim(); // Task 599: key material NEVER rides the repo — the operator arms GEM_TASK599 (Render env / local shell)

const j = async (label, url, opts = {}, timeoutMs = 90000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 240); }
    const dbg = {};
    for (const [k, v] of res.headers) {
      const kk = k.toLowerCase();
      if (kk.includes('subs-debug') || kk.includes('subtitle-error')) dbg[kk] = v;
    }
    console.log(`\n== ${label} -> HTTP ${res.status} ${url.slice(0, 80)}`);
    for (const [k, v] of Object.entries(dbg)) console.log(`   ${k}: ${String(v).slice(0, 360)}`);
    return { status: res.status, body, dbg };
  } finally { clearTimeout(t); }
};

const save = await j('create throwaway', '/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    password: PASSWORD,
    config: {
      sub_langs_primary: 'en', sub_langs_secondary: 'ta', sub_dual: 'on',
      tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM, tr_target_langs: 'ta',
    },
  }),
}, 30000);
if (!save.body?.userUUID) { console.log('SAVE FAILED'); process.exit(1); }
const uuid = save.body.userUUID;
console.log('   uuid:', uuid);
try {
  const dog = await j('Dog Stars identity', `/${uuid}/subtitles/movie/tmdb:1384216.json`);
  const subs = Array.isArray(dog.body?.subtitles) ? dog.body.subtitles : [];
  const make = subs.filter(s => /AI/.test(s.label || ''));
  console.log(`   tracks=${subs.length} make=${make.length}`);
  if (!make.length) { console.log('   NO MAKE ENTRIES — gate failed'); process.exit(0); }
  const url = make[0].url;
  console.log(`\n== xlat: ${make[0].label}`);
  for (let round = 1; round <= 4; round++) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      const text = await res.text();
      const cues = (text.match(/-->/g) || []).length;
      const err = res.headers.get('x-subtitle-error') || '';
      const cls = /in progress/.test(text) && cues <= 1 ? 'LOADING' : /translation failed/i.test(text) ? 'ERROR-CUE' : 'TRANSLATED';
      console.log(`   poll${round}: HTTP${res.status} ${text.length}B cues=${cues} ${cls}${err ? ` xerr="${err.slice(0, 140)}"` : ''}`);
      if (cls === 'TRANSLATED' || cls === 'ERROR-CUE') {
        const lines = text.split('\n').filter(l => l.trim() && !l.includes('-->') && !/^\d+$/.test(l.trim())).slice(0, 6);
        console.log('   text:', lines.slice(0, 4).join(' | ').slice(0, 300));
        if (cls === 'TRANSLATED') break;
      }
      if (round < 4) await new Promise(r => setTimeout(r, 70000));
    } catch (e) { console.log(`   poll${round} FAIL: ${e.message}`); }
    finally { clearTimeout(to); }
  }
  // googletranslate keyless lane (Task 590's proven path) for contrast
  console.log('\n== keyless googletranslate lane for contrast — re-configured:');
  const up = await j('update to googletranslate', '/api/config/update', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uuid, password: PASSWORD, config: { tr_enabled: 'on', tr_provider: 'googletranslate', tr_target_langs: 'ta', sub_langs_primary: 'en', sync_id: 'u' + uuid.replace(/-/g, '') } }),
  }, 30000);
  console.log('   update:', up.status);
  const dog2 = await j('Dog Stars identity (gt)', `/${uuid}/subtitles/movie/tmdb:1384216.json`);
  const make2 = (dog2.body?.subtitles || []).filter(s => /AI/.test(s.label || ''));
  console.log(`   make=${make2.length}`, make2.slice(0, 2).map(s => s.label));
  if (make2.length) {
    const url2 = make2[0].url;
    for (let round = 1; round <= 3; round++) {
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 60000);
      try {
        const res = await fetch(url2, { signal: ctrl.signal });
        const text = await res.text();
        const cues = (text.match(/-->/g) || []).length;
        const err = res.headers.get('x-subtitle-error') || '';
        const cls = /in progress/.test(text) && cues <= 1 ? 'LOADING' : /translation failed/i.test(text) ? 'ERROR-CUE' : 'TRANSLATED';
        console.log(`   poll${round}: HTTP${res.status} ${text.length}B cues=${cues} ${cls}${err ? ` xerr="${err.slice(0, 140)}"` : ''}`);
        if (cls !== 'LOADING') {
          const lines = text.split('\n').filter(l => l.trim() && !l.includes('-->') && !/^\d+$/.test(l.trim())).slice(0, 6);
          console.log('   text:', lines.slice(0, 4).join(' | ').slice(0, 300));
          break;
        }
        if (round < 3) await new Promise(r => setTimeout(r, 40000));
      } catch (e) { console.log(`   poll${round} FAIL: ${e.message}`); }
      finally { clearTimeout(to); }
    }
  }
} finally {
  for (let i = 1; i <= 3; i++) {
    const del = await j(`purge try${i}`, `/api/config/delete-user/${uuid}`, {
      method: 'DELETE', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    }, 30000);
    if (del.status === 200) { console.log('   PURGED'); break; }
    await new Promise(r => setTimeout(r, 8000));
  }
}
