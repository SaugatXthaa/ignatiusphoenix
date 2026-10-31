// Task 423 probe #3 — the REAL client path test.
// The user's install URL is /stremio/:uuid/manifest.json whose resources use
// implied URLs → the client calls /stremio/:uuid/subtitles/... and
// /stremio/:uuid/stream/... . Compare that face against the s-form on the
// SAME account, same title, same config (en+ko+dual). Purge is crash-proof.

const BASE = process.env.PHOENIX_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task423-throwaway-pw';

const fetchB = async (url, opts = {}, timeoutMs = 90000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null; try { body = JSON.parse(text); } catch { body = text.slice(0, 150); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    return { status: res.status, body, dbg };
  } finally { clearTimeout(t); }
};

const summarize = (subs) => {
  const langs = {};
  for (const s of subs) langs[s.lang] = (langs[s.lang] || 0) + 1;
  return `tracks=${subs.length} dual=${subs.filter(s => s.dual).length} langs=${JSON.stringify(langs)}`;
};

const save = await fetchB('/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: PASSWORD, config: { sub_langs_primary: 'en', sub_langs_secondary: 'ko', sub_dual: 'on' } }),
}, 30000);
const uuid = save.body?.userUUID;
console.log('account:', uuid);
if (!uuid) { console.log('SAVE FAILED', JSON.stringify(save.body)); process.exit(1); }
const sid = 'u' + uuid.replace(/-/g, '');

try {
  // A. the REAL client face
  const a = await fetchB(`/stremio/${uuid}/subtitles/movie/tt1375666.json`);
  console.log(`\nA. /stremio/:uuid/subtitles -> ${a.status} debug: ${a.dbg.subsDebug || '(none)'}`);
  console.log('  ', summarize(a.body?.subtitles || []));

  // B. the s-form face on the SAME account
  const b = await fetchB(`/su${sid}/subtitles/movie/tt1375666.json`);
  console.log(`\nB. /su<sid>/subtitles      -> ${b.status} debug: ${b.dbg.subsDebug || '(none)'}`);
  console.log('  ', summarize(b.body?.subtitles || []));

  // C. the real client stream face
  const c = await fetchB(`/stremio/${uuid}/stream/movie/tt1375666.json`);
  const cards = c.body?.streams || [];
  const withSubs = cards.filter(s => (s.subtitles || []).length).length;
  const dualCards = cards.filter(s => (s.subtitles || []).some(t => t.dual || /dual/i.test(String(t.label || '')))).length;
  console.log(`\nC. /stremio/:uuid/stream -> ${c.status} cards=${cards.length} withSubs=${withSubs} dualCards=${dualCards}`);

  // D. series on the real client face
  const d = await fetchB(`/stremio/${uuid}/subtitles/series/tt10919420:1:1.json`);
  console.log(`\nD. /stremio/:uuid/subtitles series -> ${d.status} debug: ${d.dbg.subsDebug || '(none)'}`);
  console.log('  ', summarize(d.body?.subtitles || []));

  console.log('\nVERDICT INPUTS: A vs B track counts, C card subs, D series face.');
} finally {
  const del = await fetchB(`/api/config/delete-user/${uuid}`, {
    method: 'DELETE', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000).catch(e => ({ status: 'crash', body: { err: e.message } }));
  console.log('\npurge:', del.status, JSON.stringify(del.body).slice(0, 100));
}
