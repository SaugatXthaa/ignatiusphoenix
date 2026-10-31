// Task 424 probe — account face (/stremio/:uuid/subtitles) FULL dump for Moana 2026:
// per-track lang + label + dual flag, exactly as the user's client receives them.
// Throwaway account, purged in finally (Task 423 probe pattern).
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task424-throwaway-pw';

const fetchB = async (url, opts = {}, timeoutMs = 90000) => {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 150); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    return { status: res.status, body, dbg };
  } finally { /* timer freed with the controller */ }
};

const save = await fetchB('/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on' } }),
}, 30000);
const uuid = save.body?.userUUID;
console.log('account:', uuid);
if (!uuid) { console.log('SAVE FAILED', JSON.stringify(save.body)); process.exit(1); }

try {
  const a = await fetchB(`/stremio/${uuid}/subtitles/movie/tmdb:1108427.json`);
  console.log(`\n/stremio/:uuid/subtitles Moana -> ${a.status}`);
  console.log(`debug: ${a.dbg.subsDebug || '(none)'}`);
  const subs = Array.isArray(a.body?.subtitles) ? a.body.subtitles : [];
  const byLang = {};
  for (const s of subs) {
    const l = String(s.lang || '?');
    byLang[l] = (byLang[l] || 0) + 1;
  }
  console.log(`tracks=${subs.length}; byLang=${JSON.stringify(byLang)}`);
  console.log('label coverage:', subs.filter((s) => s.label).length, '/', subs.length, 'tracks carry a label');
  console.log('dual flag on wire:', subs.filter((s) => s.dual === true).length);
  console.log('\nALL tracks (lang | label | dual):');
  for (const s of subs) console.log(`  ${String(s.lang).padEnd(6)} | ${String(s.label || '(no label)').slice(0, 55).padEnd(55)} | ${s.dual === true ? 'DUAL' : ''}`);
} finally {
  const del = await fetchB(`/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000).catch((e) => ({ status: 'crash', body: { err: e.message } }));
  console.log('\npurge:', del.status, JSON.stringify(del.body).slice(0, 100));
}
