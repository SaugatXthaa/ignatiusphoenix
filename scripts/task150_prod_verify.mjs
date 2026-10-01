#!/usr/bin/env node
// Task 150 — PROD verify: deploy convergence + the three workstreams.
// ① deploy: manifest 1.3.2, v=138 assets, versioned-asset immutable caching
// ② Animo: aggregate /stream now carries proxy-routed Animo cards (deadline
//    mint + parallel session's IP-binding proxy contract, merged)
// ③ device-perspective playback sanity rounds: Frieren S1E1 + S1E28,
//    Breaking Bad S1E1 + S5E14 (Ozymandias)
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
};
const j = async (url, ms = 110000) => (await fetch(url, { signal: AbortSignal.timeout(ms) })).json();

console.log(`deploy-wait at ${BASE}`);
let live = false;
for (let i = 0; i < 40 && !live; i++) {
  try {
    const r = await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) });
    const html = await r.text();
    if (html.includes('configure.js?v=138')) live = true;
  } catch { /* restarting */ }
  if (!live) await new Promise((r) => setTimeout(r, 15000));
}
ok('deploy live (v=138 served)', live);
if (!live) process.exit(1);

// ① version/asset surface
const man = await j(`${BASE}/manifest.json`);
ok('manifest 1.3.2', man.version === '1.3.2', man.version);
const ar = await fetch(`${BASE}/public/configure.js?v=138`, { method: 'HEAD' });
ok('versioned asset immutable 7d', (ar.headers.get('cache-control') || '').includes('immutable'), ar.headers.get('cache-control'));
const ar2 = await fetch(`${BASE}/public/configure.js`, { method: 'HEAD' });
ok('unversioned asset keeps revalidation', (ar2.headers.get('cache-control') || '').includes('max-age=0'), ar2.headers.get('cache-control'));
const src = await (await fetch(`${BASE}/public/configure.js?v=138`)).text();
ok('toolbar nowrap shipped', src.includes('"editor-toolbar-actions"') && src.includes('"Reset")') && !src.includes('"Reset to Default")'));
const css = await (await fetch(`${BASE}/public/configure.css?v=138`)).text();
ok('toolbar CSS nowrap shipped', css.includes('.editor-toolbar-actions') && css.includes('flex-wrap: nowrap'));

// ② Animo aggregate (the headline fix) — Frieren S1E1
const fri = await j(`${BASE}/stream/series/tt22248376:1:1.json`);
const fs2 = fri.streams || [];
const animo = fs2.filter((x) => (x.url || '').includes('4animo'));
ok('Animo cards in Frieren aggregate', animo.length > 0, `${animo.length} cards, total ${fs2.length}`);
ok('Animo cards proxy-routed (playable contract)', animo.every((x) => (x.url || '').includes('/proxy?url=')));

// ③ device-perspective rounds
const rounds = [
  ['Frieren S1E28 (finale)', 'tt22248376:1:28'],
  ['Breaking Bad S1E1', 'tt0903747:1:1'],
  ['Breaking Bad S5E14 (Ozymandias)', 'tt0903747:5:14'],
];
for (const [label, id] of rounds) {
  const t0 = Date.now();
  let n = -1, sources = 0;
  try {
    const d = await j(`${BASE}/stream/series/${id}.json`);
    const st = d.streams || [];
    n = st.length;
    sources = new Set(st.map((x) => String(x.name || '').split('·')[2]?.trim()).filter(Boolean)).size;
  } catch (e) { n = `ERR ${e.message.slice(0, 30)}`; }
  ok(`round: ${label}`, typeof n === 'number' && n > 0, `${n} streams from ${sources} sources @${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

console.log(`\nPROD VERIFY: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
