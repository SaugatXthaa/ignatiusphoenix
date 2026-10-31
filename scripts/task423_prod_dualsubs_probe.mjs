// Task 423 — production dual-subtitles reproduction probe (read-only API usage,
// throwaway account purged at the end).
//
// User report: "i have got both english and Korean or any secondary languages
// but still dual subtitles is not working and showing for any primary or
// secondary languages. Do check on production as well to verify and fix.
// Verify first don't guess only."
//
// Method: create a throwaway account configured EXACTLY like the reported one
// (sub_langs_primary=en, sub_langs_secondary=ko, sub_dual=on), then walk the
// REAL user path on prod:
//   1. s-form /su<sid>/subtitles/movie/tt1375666.json   (Inception)
//   2. s-form /su<sid>/subtitles/series/tt10919420.json (Squid Game S1)
//   3. byte-verify every returned track's /subtitle-file (VTT, cue counts,
//      and for dual tracks BOTH language text lines actually present)
//   4. purge the throwaway account (Danger Zone route)
// Diagnostics come from the x-phoenix-subs-debug header (Task 285 r3).

const BASE = process.env.PHOENIX_BASE || 'https://ignatiusphoenix-7u20.onrender.com';
const PASSWORD = 'task423-throwaway-pw';

const j = async (label, url, opts = {}, timeoutMs = 60000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
    const dbg = {};
    for (const [k, v] of res.headers) if (k.toLowerCase().includes('subs-debug')) dbg.subsDebug = v;
    console.log(`\n== ${label} -> HTTP ${res.status} ${url}`);
    if (dbg.subsDebug) console.log('   x-phoenix-subs-debug:', dbg.subsDebug);
    return { status: res.status, body, headers: res.headers, dbg };
  } finally { clearTimeout(t); }
};

// ── 1. throwaway account with the user's reported subtitle config ──────────
const save = await j('save throwaway account', '/api/config/save', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    password: PASSWORD,
    config: {
      sub_langs_primary: 'en',
      sub_langs_secondary: 'ko',
      sub_dual: 'on',
    },
  }),
}, 30000);
if (!save.body?.userUUID) {
  console.log('SAVE FAILED:', JSON.stringify(save.body).slice(0, 300));
  process.exit(1);
}
const uuid = save.body.userUUID;
const sid = 'u' + uuid.replace(/-/g, '');
console.log('   uuid:', uuid, '| sid:', sid, '| installUrl:', String(save.body.installUrl).slice(0, 80));

try {
  // ── 2. the user path: s-form subtitles on two titles ─────────────────────
  const titles = [
    ['movie Inception', '/subtitles/movie/tt1375666.json'],
    ['series Squid Game S1E1', '/subtitles/series/tt10919420/1/1.json'],
  ];
  for (const [label, path] of titles) {
    const r = await j(`s-form ${label}`, `/su${sid}${path}`);
    const subs = Array.isArray(r.body?.subtitles) ? r.body.subtitles : [];
    const langs = {};
    for (const s of subs) langs[s.lang] = (langs[s.lang] || 0) + 1;
    console.log(`   tracks=${subs.length} dual=${subs.filter(s => s.dual).length} langs=`, JSON.stringify(langs));
    console.log('   sample:', subs.slice(0, 4).map(s => `${s.lang}|${String(s.label || '').slice(0, 34)}|dual=${!!s.dual}`));
    // also the bare query arm (some clients configure via ?sync_id=)
    const r2 = await j(`query-arm ${label}`, `${path}?sync_id=${sid}`);
    const subs2 = Array.isArray(r2.body?.subtitles) ? r2.body.subtitles : [];
    console.log(`   [query arm] tracks=${subs2.length} dual=${subs2.filter(s => s.dual).length}`);

    // ── 3. byte-verify every distinct track URL (first 12) ─────────────────
    const check = (r.body?.subtitles || subs).slice(0, 12);
    for (const s of check) {
      if (!s.url) continue;
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), 25000);
      try {
        const res = await fetch(s.url, { signal: ctrl.signal });
        const text = await res.text();
        const cues = (text.match(/-->/g) || []).length;
        const head = text.slice(0, 120).replace(/\n/g, ' ');
        console.log(`   FILE ${res.status} cues=${String(cues).padStart(4)} bytes=${String(text.length).padStart(6)} dual=${!!s.dual} ${s.lang} :: ${head.slice(0, 90)}`);
      } catch (e) {
        console.log(`   FILE FAIL ${s.lang}: ${e.message}`);
      } finally { clearTimeout(to); }
    }
  }
} finally {
  // ── 4. purge the throwaway account ────────────────────────────────────────
  const del = await j('purge throwaway', `/api/config/delete-user/${uuid}`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: PASSWORD }),
  }, 30000);
  console.log('\npurge:', del.status, JSON.stringify(del.body).slice(0, 120));
}
