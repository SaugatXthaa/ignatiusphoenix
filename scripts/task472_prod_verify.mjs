#!/usr/bin/env node
// Task 472 PROD VERIFY — live Render after the 1.9.263 deploy (tilt removal
// + fast-scroll glitch root fix). Pins the production contract:
//   ① manifest 1.9.263 with the shipped 2-resource shape (stream + subtitles)
//   ② served configure.js/configure.css carry ZERO tilt code (comment-stripped
//     — the removal NOTES legitimately name the old symbols in comments)
//   ③ glow runtime + aurora display gate + stale motion-perm scrub shipped
//   ④ /configure serves; /stream e2e returns real cards (addon untouched)
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const ok = (c, n, x = "") => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${x ? " — " + x : ""}`); };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, '');

const man = await (await fetch(`${BASE}/manifest.json`)).json();
ok(man.version === '1.9.263', 'manifest version 1.9.263 live', man.version);
ok(man.id === 'community.phoenix.addon', 'manifest id unchanged', man.id);
const resNames = (man.resources || []).map((r) => (typeof r === 'string' ? r : r.name));
ok(resNames.includes('stream') && resNames.includes('subtitles'), 'manifest resource contract intact (stream + subtitles)', resNames.join(','));
ok(Array.isArray(man.types) && man.types.includes('movie') && man.types.includes('series'), 'manifest types intact', (man.types || []).join(','));

const js = await (await fetch(`${BASE}/public/configure.js`)).text();
const sjs = strip(js);
ok(!/__phxGyro|createGyroCalibrator|TILT_VERTICAL_CAP|TiltStatusRow/.test(sjs), 'PROD configure.js: zero tilt engine/bus/row symbols in code');
ok(!/addEventListener\("deviceorientation|addEventListener\("devicemotion|DeviceOrientationEvent|requestPermission/.test(sjs), 'PROD configure.js: zero device-orientation/permission code');
ok(!/perspective\(800px\)|Tilt degrees|label: "3D tilt"/.test(sjs), 'PROD configure.js: zero tilt UI/transform strings in code');
ok(/document\.addEventListener\("pointermove", onMove, \{ passive: true \}\);/.test(sjs) && /if \(!look\.glow\) return;/.test(sjs), 'PROD configure.js: glow runtime shipped (pointermove → --mx/--my, inert while off)');
ok(/R\.dataset\.lookAur = Number\(look\.aur\) > 0 \? "on" : "off";/.test(sjs), 'PROD configure.js: aurora display-gate applier shipped');
ok(/localStorage\.removeItem\("phoenix-motion-perm"\);/.test(sjs), 'PROD configure.js: stale motion-perm boot-scrub shipped');

const css = await (await fetch(`${BASE}/public/configure.css`)).text();
ok(!/\.tilt-status/.test(strip(css)), 'PROD configure.css: zero .tilt-status rules');
ok(/\.look-aur \{[^}]*display: none; \}/.test(css) && /html\[data-look-aur="on"\] \.look-aur \{ display: block; \}/.test(css), 'PROD configure.css: aurora display gate shipped');
ok(/html\[data-look-glow="on"\] \.kpi-card:hover::before \{ opacity: 1; \}/.test(css), 'PROD configure.css: hover glow radial rules intact');

const html = await (await fetch(`${BASE}/configure`)).text();
ok(html.includes('LEGAL DISCLAIMER') || html.includes('legal-gate') || html.length > 5000, 'PROD /configure serves');
const t0 = Date.now();
const st = await fetch(`${BASE}/stream/movie/tt0111161.json`, { signal: AbortSignal.timeout(90000) });
const sj = await st.json();
const cards = (sj.streams || []);
ok(st.ok && cards.length > 0, `PROD /stream/movie tt0111161 → ${cards.length} cards in ${Date.now() - t0}ms (addon behavior untouched)`);

console.log(`\ntask472_prod_verify: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
