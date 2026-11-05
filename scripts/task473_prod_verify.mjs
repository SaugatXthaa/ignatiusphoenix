// Task 473 production verification — the four UI orders + status truth, LIVE.
const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const ok = (c, n, e = '') => { if (c) { pass++; console.log('  PASS ' + n); } else { fail++; console.log('  FAIL ' + n + (e ? ' — ' + e : '')); } };

const man = await (await fetch(`${BASE}/manifest.json`)).json();
ok(man.version === '1.9.264', 'manifest live 1.9.264', man.version);

const cfgJs = await (await fetch(`${BASE}/public/configure.js`)).text();
const cfgCss = await (await fetch(`${BASE}/public/configure.css`)).text();
const stHtml = await (await fetch(`${BASE}/status`)).text();

// ① bulb pre-paint live
ok(cfgJs.includes('const paintNow = (t) => {'), '① served configure.js carries paintNow pre-paint');
ok(cfgJs.includes('applyLookToDom(look, t);'), '① paintNow pre-applies the look canvas (--lk-bgc class)');
ok(/paintNow\(next\);\s*\n\s*setTheme\(next\);/.test(cfgJs), '① stock branch pre-paints before setState');
// ② footer box gone
ok(!/\.app-footer\s*\{[^}]*background:\s*var\(--surface\)/.test(cfgCss), '② served css: .app-footer has no --surface background');
ok(!/\.app-footer\s*\{[^}]*border-top/.test(cfgCss), '② served css: .app-footer has no border-top');
ok(cfgCss.includes('.app-footer-link'), '② footer links CSS still ships');
// ③ status header reload live
ok(stHtml.includes('section-meta-row'), '③ served /status carries the section-meta-row cluster');
ok(stHtml.includes('Reload real-time status — re-check every source now'), '③ reload button label live');
ok(stHtml.includes('"Updated " + (lastUpdated === "Just now" ? "just now" : lastUpdated)'), '③ Updated just now lowercase live');
ok(stHtml.includes('embedWasHidden'), '③ reveal-edge autoRecheck live');
// ④ status API healthy
const st = await (await fetch(`${BASE}/api/status`)).json();
const ps = Object.values(st.providers || {});
const up = ps.filter((p) => p.status === 'up').length;
console.log(`  ④ live status: ${ps.length} sources, ${up} up, ${ps.length - up} down/unknown, sweeping=${st.sweeping}`);
ok(ps.length >= 79, '④ /api/status serves the full registry', String(ps.length));

console.log(`\nPROD VERIFY: ${pass} pass, ${fail} fail`);
process.exitCode = fail ? 1 : 0;
