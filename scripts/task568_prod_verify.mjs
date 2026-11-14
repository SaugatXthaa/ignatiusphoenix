#!/usr/bin/env node
// Task 568 production verify (read-only): the dirty-compare fix is LIVE on Render.
// ① /health + /manifest.json ride 1.9.363 (durable VERSION-constant equality with src/index.js)
// ② the served configure.html carries the v=302 js pin
// ③ the served configure.js carries the semantic pack compare (canon + session keys +
//    heal-defaults + both call sites + the savedBaselineCompare memo + dep join)
// ④ the chip family stands untouched (data-v 53, CHIP_V 53, iframe busters 547 ×2)
const BASE = process.argv[2] || 'https://ignatiusphoenix-7u20.onrender.com';
let pass = 0, fail = 0;
const t = (name, ok, got) => { if (ok) { pass++; console.log('ok    ' + name); } else { fail++; console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 160) + ')' : '')); } };

const idxSrc = (await import('node:fs')).readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const wantV = (idxSrc.match(/const VERSION = '([^']+)'/) || [])[1];

// poll the deploy (Render cold-starts; give it minutes)
let health = null;
for (let i = 0; i < 40; i++) {
  try { const h = await fetch(BASE + '/health', { signal: AbortSignal.timeout(20000) }); health = await h.json(); if (health.version === wantV) break; } catch {}
  await new Promise((r) => setTimeout(r, 15000));
}
t('P1 production /health rides ' + wantV, health && health.version === wantV, health && health.version);
const man = await fetch(BASE + '/manifest.json', { signal: AbortSignal.timeout(20000) }).then((r) => r.json()).catch(() => null);
t('P2 manifest.version matches the VERSION constant (durable law)', man && man.version === wantV, man && man.version);

const cfgHtml = await fetch(BASE + '/public/configure.html', { signal: AbortSignal.timeout(20000) }).then((r) => r.text()).catch(() => '');
// Task 568: the source pin is v=302; the SERVED page rides the Task-354 content-sha
// rewriter (?v=<12 hex>) — a NEW sha proves the served bytes are the NEW build.
t('P3 served configure.html rides the content-sha buster (never the raw/old hand pin)',
  /configure\.js\?v=[0-9a-f]{8,}/.test(cfgHtml) && !cfgHtml.includes('configure.js?v=301') && !cfgHtml.includes('configure.js?v=300'),
  (cfgHtml.match(/configure\.js\?v=[^"]+/) || [])[0]);

const cfgJs = await fetch(BASE + '/public/configure.js?v=302', { signal: AbortSignal.timeout(20000) }).then((r) => r.text()).catch(() => '');
t('P4 the semantic pack compare is LIVE (canon + session keys)', cfgJs.includes('function canonBadgePackForCompare') && cfgJs.includes('const BADGE_PACK_SESSION_KEYS = ["tab", "q", "sel", "titles"];'));
t('P5 the heal-default drop is LIVE', cfgJs.includes('const BADGE_PACK_HEAL_DEFAULTS = { preset: "ash", urlMode: "gist", nround: true, corners: "round", fillStyle: "default", colorBy: "group", tone: "color", mono: "#8fb4ff", accent: "#8fb4ff", pack: null };') && cfgJs.includes('delete out.deletedGroups;'));
t('P6 configDirty canonicalizes the live pack + compares vs savedBaselineCompare', /const live = buildConfig\(\);\s*\n\s*if \(typeof live\.badge_pack === "string"\) live\.badge_pack = canonBadgePackForCompare\(live\.badge_pack\);\s*\n\s*return stableConfigJson\(live\) !== savedBaselineCompare;/.test(cfgJs));
t('P7 the baseline-side memo is LIVE (savedBaselineCompare)', cfgJs.includes('const savedBaselineCompare = useMemo') && cfgJs.includes('obj.badge_pack = canonBadgePackForCompare(obj.badge_pack);'));

const chipHtml = await fetch(BASE + '/chip/', { signal: AbortSignal.timeout(20000) }).then((r) => r.text()).catch(() => '');
const cat = await fetch(BASE + '/chip/catalog.js?v=53', { signal: AbortSignal.timeout(20000) }).then((r) => r.text()).catch(() => '');
t('P8 the chip family stands untouched (data-v 53 + CHIP_V 53)', chipHtml.includes('data-v="53"') && cat.includes('window.CHIP_V = "53"'));
t('P9 configure.js iframe busters v=547 ×2 stand', (cfgJs.match(/v=547/g) || []).length === 2, (cfgJs.match(/v=547/g) || []).length);

console.log(`\ntask568_prod_verify: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
