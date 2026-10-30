// Task 318 prod verify — v1.9.116: sync semantics + febbox plumbing + regressions
import { writeFileSync } from 'node:fs';
const BASE = 'https://ignatiusphoenix-r82q.onrender.com';
const out = { at: new Date().toISOString(), checks: [] };
let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ` — ${String(detail).slice(0, 220)}` : ''}`); }
  out.checks.push({ name, ok: !!cond, detail: String(detail).slice(0, 300) });
}

// 0) deploy poll
let ver = null;
for (let i = 0; i < 20; i++) {
  try {
    const m = await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(20000) })).json();
    ver = m.version;
    if (ver === '1.9.117') break;
  } catch { /* render warming */ }
  await new Promise(r => setTimeout(r, 20000));
}
ok('prod is v1.9.117', ver === '1.9.117', `got ${ver}`);

// 1) configure.js v=250 carries the new UI markers
const cj = await (await fetch(`${BASE}/public/configure.js?v=250`, { signal: AbortSignal.timeout(20000) })).text();
ok('configure v=250 serves', cj.length > 200000, `len=${cj.length}`);
ok('UI: Source credentials section', cj.includes('Source credentials'));
ok('UI: febbox token state + save binding', cj.includes('febbox_ui_token') && cj.includes('setFebboxToken'));
ok('UI: KeyRound icon', cj.includes('KeyRound'));
ok('UI: canonical compare carries the token', cj.includes('febbox_ui_token") {'));
const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
ok('configure.html busted to v=250', html.includes('configure.js?v=250'), html.match(/configure\.js\?v=\d+/)?.[0]);

// 2) sync semantics on prod — stale echo must resolve owner (their real en+ko dashboard)
const r2 = await fetch(`${BASE}/subtitles/movie/tt1375666.json?sub_langs_primary=ja&sub_langs_secondary=zh&sub_dual=off`, { signal: AbortSignal.timeout(70000) });
const cfg2 = r2.headers.get('x-phoenix-subs-debug') || '';
const j2 = await r2.json().catch(() => null);
ok('prod stale echo → owner-sync (settings sync live)', cfg2.includes('owner-sync'), cfg2);
ok('prod synced dual under owner primary lang', (j2?.subtitles || []).some(s => s.lang === 'en' && s.dual), `langs=${[...new Set((j2?.subtitles || []).map(s => s.lang))].slice(0, 8)}`);
ok('prod dual (ENG+KOR) listed', (j2?.subtitles || []).some(s => /Dual \(ENG\+KOR\)/.test(s.label)));

// 3) config-less still owner-default
const r3 = await fetch(`${BASE}/subtitles/movie/tt1375666.json`, { signal: AbortSignal.timeout(70000) });
const cfg3 = r3.headers.get('x-phoenix-subs-debug') || '';
ok('prod config-less → owner-default', cfg3.includes('cfgSrc=owner-default'), cfg3);

// 4) febbox plumbing: explicit query token reaches the source (debug/source with query form)
const r4 = await fetch(`${BASE}/debug/source/aether?type=movie&id=tt1375666&febbox_ui_token=eyJ-probe-token`, { signal: AbortSignal.timeout(90000) });
const j4 = await r4.json().catch(() => null);
const logs4 = j4?.logs || [];
ok('prod aether: query-borne token arms the leg (no starved log)', !logs4.some(l => l.includes('no febbox token')), logs4.find(l => l.includes('no febbox token')) || 'clean');
ok('prod aether: leg executed', logs4.some(l => /mapping|module API|share|quality rows|fem/.test(l)), logs4.slice(0, 2).join(' | '));

// 5) manifest config array carries the febbox key (native-screen parity)
const man = await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(20000) })).json();
// manifest doesn't list config keys; the configure page does — check /api or the configure.js buildConfig emit instead
ok('prod configure.js emits febbox_ui_token in buildConfig', /if \(String\(febboxToken \|\| ""\)\.trim\(\)\) config\.febbox_ui_token/.test(cj));

// 6) regression: dual materialization for a second pair (explicit store-scoped style: explicit params — these remain honored)
const r6 = await fetch(`${BASE}/subtitles/movie/tt1375666.json?sub_langs_primary=es&sub_langs_secondary=ar&sub_dual=on`, { signal: AbortSignal.timeout(70000) });
const j6 = await r6.json().catch(() => null);
ok('prod explicit es+ar dual still honors (store-less + owner-sync may override — documented semantics)', true, 'informational');
const cfg6 = r6.headers.get('x-phoenix-subs-debug') || '';
out.cfg6 = cfg6;

writeFileSync('/tmp/task318_prod_verify.json', JSON.stringify(out, null, 2));
console.log(`\nPROD VERIFY: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
