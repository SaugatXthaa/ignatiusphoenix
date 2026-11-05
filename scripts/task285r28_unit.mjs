#!/usr/bin/env node
// Task 285 r28 → RE-AIMED by Task 472 (user order: "Remove 3D tilt
// permanently and completely from our configuration ui and our codes and
// files. Don't keep unused codes and files, remove if you find any, before
// that if there is any references or anything, make sure don't break while
// removing any unused files and codes. Verify first before removing.").
// The suite originally pinned the r28 MOBILE TILT FIX + TILT DEGREES DIAL;
// that feature is now REMOVED end to end, so the suite pins the REMOVAL —
// the tilt machinery can never silently return, and everything that shared
// the engine's block (the hover-glow radial) is pinned INTACT.
//   ① tilt absence: engine, calibrator, __phxGyro bus, dial, TiltStatusRow,
//     CSS row, device listeners, requestPermission, inline transform writes;
//   ② hover glow intact: toggle copy, the glow runtime (pointermove →
//     --mx/--my), the CSS radial gates, the applier dataset flag;
//   ③ Motion section ships page animation + speed + hover glow, nothing else;
//   ④ look schema: no tilt/tiltDeg keys — old saved configs drop them via
//     the LOOK_DEFAULTS whitelist; the stale phoenix-motion-perm record is
//     boot-scrubbed;
//   ⑤ aurora layer display-gated on data-look-aur="on" (Task 472 fast-scroll
//     hardening) + the card transition rule stays surface-only;
//   ⑥ the serve-time content-derived buster mechanism (Task 354) — replaces
//     the retired hand-edited ?v= literal pins (stale on origin since the
//     buster system landed).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = readFileSync(join(root, "public/configure.js"), "utf8");
const css = readFileSync(join(root, "public/configure.css"), "utf8");
const html = readFileSync(join(root, "public/configure.html"), "utf8");
const indexJs = readFileSync(join(root, "src/index.js"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const has = (s, re) => re.test(s);
const not = (s, re) => !re.test(s);
// strip comments so documentation notes about the REMOVAL can't satisfy or
// trip the code-level pins below
const codeOf = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\/\/.*$/gm, "");

console.log("① tilt is GONE — engine, bus, dial, row, listeners, transforms");
const jsCode = codeOf(js), cssCode = codeOf(css), idxCode = codeOf(indexJs);
ok("no TILT_VERTICAL_CAP", not(jsCode, /TILT_VERTICAL_CAP/));
ok("no createGyroCalibrator", not(jsCode, /createGyroCalibrator/));
ok("no __phxGyro bus", not(jsCode, /__phxGyro/));
ok("no gyroAsk / requestPermission walker", not(jsCode, /gyroAsk|DeviceOrientationEvent|requestPermission|devicemotion|deviceorientation/));
ok("no TiltStatusRow component", not(jsCode, /TiltStatusRow/));
ok("no tilt listener attach sites", not(jsCode, /addEventListener\("deviceorientation|addEventListener\("devicemotion/));
ok("no inline transform writer (perspective/rotateY/scale template gone)", not(jsCode, /perspective\(800px\)|rotateY\(\$\{/));
ok("no engine rAF loop / will-change writes on cards", not(jsCode, /willChange\s*=\s*"transform"/) && not(jsCode, /requestAnimationFrame\(frame\)/));
ok("no dataset.lookTilt writes", not(jsCode, /lookTilt/));
ok("no .tilt-status CSS", not(cssCode, /\.tilt-status/));
ok("no '3D tilt' UI copy in code", not(jsCode, /"3D tilt|label: "Tilt degrees|Tilt degrees: /));
ok("no Motion tilt-allow button class", not(cssCode, /tilt-allow/));

console.log("② hover glow KEPT (the engine's surviving consumer)");
ok("LookToggle 'Hover glow' ships", has(jsCode, /label: "Hover glow", desc: "A soft light follows your pointer over cards"/));
ok("glow runtime: pointermove → --mx/--my with deps [look.glow]", has(jsCode, /document\.addEventListener\("pointermove", onMove, \{ passive: true \}\);\s*\n\s*return \(\) => document\.removeEventListener\("pointermove", onMove\);\s*\n\s*\}, \[look\.glow\]\);/));
ok("glow runtime inert while off", has(jsCode, /if \(!look\.glow\) return;/));
ok("applier sets data-look-glow", has(jsCode, /R\.dataset\.lookGlow = look\.glow \? "on" : "off";/));
ok("CSS radial gated on data-look-glow=on", has(css, /html\[data-look-glow="on"\] \.section::before/) && has(css, /radial-gradient\(280px circle at var\(--mx, 50%\) var\(--my, 0%\)/));
ok("CSS hover/active light the radial", has(css, /html\[data-look-glow="on"\] \.kpi-card:hover::before \{ opacity: 1; \}/));

console.log("③ Motion section content (post-removal shape)");
ok("Page animation chips present", has(jsCode, /"Page animation"/));
ok("Animation speed range present", has(jsCode, /label: "Animation speed"/));
ok("removal note names Task 472", has(js, /the r28 TiltStatusRow are REMOVED with their engine/));

console.log("④ look schema: tilt keys dropped, stale permission record scrubbed");
ok("LOOK_DEFAULTS carries no tilt/tiltDeg", not(jsCode, /tilt: false|tiltDeg:/));
ok("parse has no tiltDeg clamp/migration", not(jsCode, /out\.tiltDeg/));
ok("lookV stamp kept", has(jsCode, /out\.lookV = LOOK_DEFAULTS\.lookV;/));
ok("whitelist loop drops unknown (tilt) keys by construction", has(jsCode, /for \(const k of Object.keys\(LOOK_DEFAULTS\)\)/));
ok("stale phoenix-motion-perm boot-scrubbed", has(jsCode, /localStorage\.removeItem\("phoenix-motion-perm"\)/));
ok("LS table no longer defines motionPerm", not(codeOf(js.replace(/localStorage\.removeItem\("phoenix-motion-perm"\)[^\n]*/, "")), /motionPerm:/));

console.log("⑤ aurora display gate + surface-only card transition");
ok("applier sets data-look-aur", has(jsCode, /R\.dataset\.lookAur = Number\(look\.aur\) > 0 \? "on" : "off";/));
ok("aurora hidden by default, shown only when on", has(css, /\.look-aur \{ position: fixed; inset: 0; z-index: -2; overflow: hidden; pointer-events: none; opacity: var\(--lk-aur, 0\); transition: opacity \.6s ease; display: none; \}/) && has(css, /html\[data-look-aur="on"\] \.look-aur \{ display: block; \}/));
ok("card transition stays surface-only (no transform transition)", has(css, /html\[data-look\] \.section, html\[data-look\] \.kpi-card, html\[data-look\] \.summary-panel \{\s*\n\s*transition: border-color \.3s, background \.4s;/));

console.log("⑥ serve-time content-derived busters (Task 354 mechanism, replaces literal ?v= pins)");
// raw-text pins: index.js strings contain /* sequences that make naive
// comment-stripping unsafe — these exact code strings are unique enough that
// comment text can never satisfy them.
ok("configureAssetBuster hashes asset bytes", has(indexJs, /createHash\('sha1'\)\.update\(readFileSync\(join\(CONFIGURE_PUBLIC_DIR, name\)\)\)/));
ok("sendConfigureHtml rewrites the js URL with the derived buster", has(indexJs, /const jsUrl = `\/public\/configure\.js\?v=\$\{jsV \|\| Date\.now\(\)\.toString\(36\)\}`;/));
ok("versioned /public assets cache immutable; unversioned revalidate", has(idxCode, /if \(res\.req\?\.query\?\.v\) res\.setHeader\('Cache-Control', 'public, max-age=604800, immutable'\);/));
ok("configure.html still references the assets (buster added at serve time)", has(html, /\/public\/configure\.js/) && has(html, /\/public\/configure\.css/));

console.log(`\ntask285r28_unit (Task 472 re-aim): ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
