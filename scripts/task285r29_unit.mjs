// task285r29_unit — RE-AIMED by Task 472 (user order: "Remove 3D tilt
// permanently and completely from our configuration ui and our codes and
// files"). The suite originally pinned the r29/r31 TILT SEMANTICS (0 default,
// axis split, ±20° vertical cap); that feature is REMOVED end to end, so the
// tilt sections now pin the REMOVAL (it can never silently return) and the
// surviving surfaces keep their original pins:
//   1. look schema: no tilt keys anywhere; the lookV schema stamp remains.
//   2. parse: the tiltDeg clamp/migration are gone; the stamp always rides.
//   3. engine block: the tilt targets/loop are gone; the glow runtime rides
//      [look.glow] deps only; lookDynRef survives for the device-flip reader.
//   4. Status box full size (Task 297 content-sizing fit) — unchanged pins.
//   5. Themes copy: no tilt UI strings remain.
//   6. Animo zanix.tr migration sanity — unchanged pins.
//   7. Version shape + serve-time content-derived busters (the hand-edited
//      ?v= literal pins retired with the Task-354 mechanism).
// Pure-source: reads the served bundle text.
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/configure.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
const statusHtml = readFileSync(new URL('../public/status.html', import.meta.url), 'utf8');
const animoSrc = readFileSync(new URL('../src/source/Animo.js', import.meta.url), 'utf8');
const indexJs = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ''}`); }
};

console.log('\n== 1. Tilt removed from the look schema (Task 472 user order) ==');
check('LOOK_DEFAULTS carries no tilt/tiltDeg keys', !/tilt:\s*false,/.test(js) && !/tiltDeg:\s*\d,/.test(js));
check('no TILT_VERTICAL_CAP constant', !/const TILT_VERTICAL_CAP/.test(js));
check('lookV schema stamp exists in defaults', /lookV:\s*2,/.test(js));

console.log('\n== 2. lookV stamping (the tilt migration lines are gone with the key) ==');
check('no legacy 360 coercion pin left', !/out\.tiltDeg === 360/.test(js));
check('parsed result always stamped current schema', /out\.lookV = LOOK_DEFAULTS\.lookV;/.test(js));
check('parse whitelist loop intact (drops unknown keys incl. old tilt keys)', /for \(const k of Object\.keys\(LOOK_DEFAULTS\)\)/.test(js));

console.log('\n== 3. Engine block: tilt loop gone, glow runtime intact ==');
// code-level pins on a comment-stripped copy: the Task-472 removal notes
// legitimately name the removed machinery in comments; absence is pinned on
// CODE text only.
const jsCode = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/.*$/gm, '');
check('no device-orientation/motion listeners anywhere', !/addEventListener\("deviceorientation|addEventListener\("devicemotion/.test(jsCode));
check('no __phxGyro bus reads', !/__phxGyro/.test(jsCode));
check('no per-frame transform writer (perspective template gone)', !/perspective\(800px\)/.test(jsCode));
check('glow runtime deps are [look.glow] ONLY', /\}, \[look\.glow\]\);/.test(jsCode));
check('glow runtime inert while the toggle is off', /if \(!look\.glow\) return;/.test(jsCode));
check('lookDynRef mirror exists (device-flip reader)', /const lookDynRef = useRef\(look\);/.test(jsCode) && /lookDynRef\.current = look;/.test(jsCode));
check('no tilt read through lookDynRef remains', !/lookDynRef\.current\.tiltDeg/.test(jsCode));
check('damping read via lookDynRef removed with the loop', !/Number\(lookDynRef\.current\.animSpd\)/.test(jsCode));

console.log('\n== 4. Status box full size ==');
check('inline 72vh gone from the embed box', !/height: "72vh"/.test(js));
// Task 297 (user, img_5218 "show fitting full"): the viewport-fill guess
// (innerHeight - top) was replaced by content sizing — the embed posts its
// real document height and the box fits it exactly, both directions.
check('fit effect: content sizing replaces the viewport guess (Task 297)', /"phoenix-status-height"/.test(js) && !/window\.innerHeight - top/.test(js));
check('fit effect re-fits on resize + orientationchange', /window\.addEventListener\("resize", nudge\)/.test(js) && /window\.addEventListener\("orientationchange", nudge\)/.test(js));
check('CSS full-bleed: content padding cancelled', /\.status-embed-box \{[\s\S]*?margin-left: -24px;/.test(css));
check('CSS mobile full-bleed (-16px)', /@media \(max-width: 900px\) \{\s*\.status-embed-box \{ margin-left: -16px; margin-right: -16px; \}/.test(css));
check('status.html embed shell is full width', /body\.embed-mode \.app-shell \{[\s\S]*?width: 100%;/.test(statusHtml));

console.log('\n== 5. Themes UI copy: zero tilt strings ==');
check('no "3D tilt" toggle copy', !/label: "3D tilt"/.test(js));
check('no "Tilt degrees" range row', !/label: "Tilt degrees"/.test(js));
check('no tilt status copy remnants', !/Device tilt active|Allow motion access|Waiting for motion data/.test(js));
check('Hover glow toggle still ships', /label: "Hover glow", desc: "A soft light follows your pointer over cards"/.test(js));

console.log('\n== 6. Animo zanix.tr migration sanity ==');
check('SITE_BASE is zanix.tr', /const SITE_BASE = 'https:\/\/zanix\.tr';/.test(animoSrc));
check('CDN_BASE still cdn.4animo.xyz', /const CDN_BASE = 'https:\/\/cdn\.4animo\.xyz';/.test(animoSrc));
check('token-gated episodes chain (X-Page-Token + Sec-Fetch)', /X-Page-Token/.test(animoSrc) && /Sec-Fetch-Site/.test(animoSrc));
check('hd-1/hd-2 target construction', /embed\/hd-1\/\$\{episode\.id\}/.test(animoSrc) && /embed\/hd-2\/ani\/\$\{episode\.ani\}/.test(animoSrc));
check('flixera deliberately excluded', /FLIXERA \(s-1\) IS DELIBERATELY NOT SHIPPED/.test(animoSrc) && !/flixera\.co\/embed/.test(animoSrc.replace(/\/\/.*$/gm, '')));
check('master #EXTM3U validation kept', /startsWith\('#EXTM3U'\)/.test(animoSrc));
check('episodes cache present', /episodesCache/.test(animoSrc) && /EPISODES_TTL/.test(animoSrc));
check('search cache present', /searchCache/.test(animoSrc) && /SEARCH_TTL/.test(animoSrc));

console.log('\n== 7. Version shape + content-derived busters (Task 354, replaces literal ?v= pins) ==');
check('addon VERSION semver (version-agnostic per r21 rule)', /const VERSION = '\d+\.\d+\.\d+';/.test(indexJs));
check('buster derived from asset bytes at serve time', /createHash\('sha1'\)\.update\(readFileSync\(join\(CONFIGURE_PUBLIC_DIR, name\)\)\)/.test(indexJs));
check('configure.html references the assets (busted at serve time)', /\/public\/configure\.js/.test(html) && /\/public\/configure\.css/.test(html));

console.log(`\n${'='.repeat(52)}\ntask285r29_unit (Task 472 re-aim): ${pass} pass, ${fail} fail\n`);
process.exit(fail ? 1 : 0);
