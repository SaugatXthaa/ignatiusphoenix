// Task 599d — gemini terminal-state verdict on Render egress: recreate the
// throwaway with ONLY the gemini lane, poll up to 10 min (90s cadence), print
// every state transition + X-Subtitle-Error, purge at the end.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task599-throwaway-pw';
const GEM = String(process.env.GEM_TASK599 || '').trim(); // Task 599: key material NEVER rides the repo — the operator arms GEM_TASK599 (Render env / local shell)

const save = await fetch(BASE + '/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    password: PASSWORD,
    config: { sub_langs_primary: 'en', tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM, tr_target_langs: 'ta' },
  }),
}).then(r => r.json());
if (!save?.userUUID) { console.log('SAVE FAILED', JSON.stringify(save).slice(0, 200)); process.exit(1); }
const uuid = save.userUUID;
console.log('uuid:', uuid);
try {
  const dog = await fetch(`${BASE}/${uuid}/subtitles/movie/tmdb:27205.json`).then(r => r.json());
  const make = (dog.subtitles || []).filter(s => /AI/.test(s.label || ''));
  console.log('make entries:', make.length, make.map(s => s.label));
  if (!make.length) { console.log('NO MAKE ENTRIES'); process.exit(0); }
  const url = make[0].url;
  const t0 = Date.now();
  for (let round = 1; round <= 7; round++) {
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 60000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      const text = await res.text();
      const cues = (text.match(/-->/g) || []).length;
      const err = res.headers.get('x-subtitle-error') || '';
      const cls = /in progress/.test(text) && cues <= 1 ? 'LOADING' : /translation failed/i.test(text) ? `ERROR-CUE(${text.match(/AI translation failed: ([^\n]*)/)?.[1]?.slice(0, 90) || '?'})` : 'TRANSLATED';
      console.log(`t+${Math.round((Date.now() - t0) / 1000)}s poll${round}: HTTP${res.status} ${text.length}B cues=${cues} ${cls}${err ? ` xerr="${err.slice(0, 120)}"` : ''}`);
      if (cls !== 'LOADING') break;
    } catch (e) { console.log(`poll${round} FAIL: ${e.message}`); }
    finally { clearTimeout(to); }
    await new Promise(r => setTimeout(r, 85000));
  }
} finally {
  for (let i = 1; i <= 3; i++) {
    const del = await fetch(`${BASE}/api/config/delete-user/${uuid}`, {
      method: 'DELETE', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    console.log('purge', i, del.status);
    if (del.status === 200) break;
    await new Promise(r => setTimeout(r, 8000));
  }
}
