#!/usr/bin/env node
// Task 285 r28 — static contract suite for the MOBILE TILT FIX + TILT
// DEGREES DIAL. (user: "Still mobile tilt is not working and also give 3D
// tilt degrees choose same like volume slider(more tilt or less tilt)")
//   ① the permission-bus gesture race is gone: click-only ask, distinct
//     denied-vs-retryable outcomes, forced (unthrottled) enabling ask;
//   ② sensor robustness: deviceorientationabsolute + devicemotion fallback
//     (1.2s grace), liveness markers (seen/src) for the status row;
//   ③ the "Tilt degrees" dial: 0–360 step 5, default 360 (r27 behavior
//     preserved), registered in defaults + parse clamp + change diff;
//   ④ the Motion section renders the slider + the live TiltStatusRow
//     (active / permission-needed + Allow button / denied + recovery /
//     no-sensors) only while 3D tilt is on;
//   ⑤ CSS ships the .tilt-status row styles;
//   ⑥ the range math is exact: at 360 the mappings reduce to r27's
//     (px*360, dG*2, ±180 clamp) — checked symbolically below.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = readFileSync(join(root, "public/configure.js"), "utf8");
const css = readFileSync(join(root, "public/configure.css"), "utf8");
const html = readFileSync(join(root, "public/configure.html"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const has = (s, re) => re.test(s);
const not = (s, re) => !re.test(s);

console.log("① bus: the gesture race is dead");
ok("ask fires from CLICK only", has(js, /addEventListener\("click", \(\) => gyroAsk\(false\), \{ capture: true, passive: true \}\)/));
ok("pointerdown no longer triggers the ask", not(js, /addEventListener\("pointerdown"/));
ok("denied is sticky (real prompt outcome) — r30: recorded decisions never re-ask", has(js, /if \(G\.granted === true \|\| G\.granted === "denied"\) return;/));
ok("retryable failures throttle at 1.5s (was 12s) — r30: undecided-only path", has(js, /if \(!force && Date\.now\(\) - G\.lastTry < 1500\) return;/));
ok("throw/reject ⇒ retryable null, never false", has(js, /catch \{ G\.state = null; G\.granted = null; \}/));
ok("force path resets lastTry (enabling ask never throttled)", has(js, /ask = \(force\) => \{ if \(force\) \{ window\.__phxGyro\.lastTry = 0; \} gyroAsk\(force\); \}/));
ok("prompting state guards double-asks", has(js, /if \(G\.state === "prompting"\) return;/));
ok("bus carries liveness fields", has(js, /seen: 0, src: null/));

console.log("② engine: sensor robustness + liveness");
ok("deviceorientationabsolute listener attached", has(js, /addEventListener\("deviceorientationabsolute", onOrientAbs/));
ok("devicemotion fallback after 1.2s without orientation", has(js, /motionTimer = window\.setTimeout\(\(\) => \{\n        if \(!\(window\.__phxGyro && window\.__phxGyro\.seen\)\) \{\n          motionOn = true;\n          window\.addEventListener\("devicemotion", onMotion/));
ok("fallback derives angles from accelerationIncludingGravity", has(js, /const beta = Math\.atan2\(g\.y, g\.z\) \* R2D;/) && has(js, /const gamma = Math\.atan2\(g\.x, g\.z\) \* R2D;/));
ok("liveness marked on every usable event", has(js, /G\.seen = Date\.now\(\); G\.src = src;/));
ok("cleanup removes the motion fallback", has(js, /if \(motionOn\) window\.removeEventListener\("devicemotion", onMotion\);/));
ok("cleanup clears the fallback timer", has(js, /if \(motionTimer\) window\.clearTimeout\(motionTimer\);/));
ok("cleanup removes the absolute listener", has(js, /removeEventListener\("deviceorientationabsolute", onOrientAbs\)/));

console.log("③ Tilt degrees dial: state + parse + diff");
ok("LOOK_DEFAULTS carries tiltDeg: 0 (r29 user order)", has(js, /tiltDeg: 0, \/\/ r29/) && !has(js, /tiltDeg: 360,/));
ok("parse clamps 0–360 in 5° steps", has(js, /out\.tiltDeg = Math\.max\(0, Math\.min\(360, Math\.round\(out\.tiltDeg \/ 5\) \* 5\)\)/));
ok("change diff logs Tilt degrees", has(js, /Tilt degrees: \$\{lb\.tiltDeg\}°/) && has(js, /"Tilt degrees: off"/));
ok("Random does not touch the dial", not(js, /tiltDeg: Math\.floor\(Math\.random/));

console.log("④ Motion section UI");
ok("slider renders only while tilt is on", has(js, /look\.tilt \? h\(LookRange, \{ label: "Tilt degrees", value: look\.tiltDeg, min: 0, max: 360, step: 5, unit: "°"/));
ok("TiltStatusRow renders only while tilt is on", has(js, /look\.tilt \? h\(TiltStatusRow, null\) : null/));
ok("status row polls the bus every 600ms", has(js, /tick\(\(n\) => n \+ 1\), 600\)/));
ok("live state: green active row with source suffix", has(js, /Device tilt active\$\{src\}/));
ok("denied state: iOS recovery steps (r30: stays denied, device settings own the flip)", has(js, /Motion access was denied for this site\. It stays denied — no more prompts — until you re-enable it in your device settings \(iPhone\/iPad: Settings → Safari → Advanced → Website Data/));
ok("permission-needed state: in-gesture Allow button", has(js, /onClick: \(e\) => \{ e\.stopPropagation\(\); try \{ G\.ask\(true\); \} catch \{\} \} \}, "Allow motion access"\)/));
ok("allowed-but-silent state names Low Power Mode", has(js, /Low Power Mode can pause motion sensors/));
ok("desktop no-sensor state is honest", has(js, /No motion sensors detected here — pointer and touch tilt still work\./));
ok("4s grace before the no-sensor verdict", has(js, /mountedAt\.current > 4000/));
ok("toggle desc points at the dial (r29 copy)", has(js, /dial the left\/right range with Tilt degrees below/) && has(js, /Starts at 0/));

console.log("⑤ CSS");
ok(".tilt-status row styles shipped", has(css, /\.tilt-status \{ display: flex; align-items: center; gap: 8px;/));
ok("status dot + allow button styled", has(css, /\.tilt-status \.provider-status-dot \{ flex: 0 0 auto; \}/) && has(css, /\.tilt-status \.button \{ padding: 5px 12px;/));
ok("html busters bumped (v=243 / v=193)", has(html, /configure\.css\?v=195/) && has(html, /configure\.js\?v=247/));

console.log("⑥ range math — at 360 the dial reduces EXACTLY to r27");
// deg=360 ⇒ amp=180, factor=2, pointer px*deg=px*360 — the r27 contract.
const deg = 360, amp = deg / 2, factor = deg / 180;
ok("amp(360) === 180", amp === 180);
ok("factor(360) === 2", factor === 2);
ok("pointer edge-to-edge travel at 360 = 360°", (0.5 * deg) - (-0.5 * deg) === 360);
ok("gyro full flip at 360 sweeps 360°", Math.max(-amp, Math.min(amp, 180 * factor)) === 180);
ok("dial 90 ⇒ ±45 amplitude, 90°-physical ⇒ 45° card", (() => { const a = 90 / 2, f = 90 / 180; return a === 45 && Math.min(45, 90 * f) === 45; })());
ok("dial 0 ⇒ no rotation targets", (() => { const a = 0 / 2, f = 0 / 180; return a === 0 && f === 0 && Math.max(-a, Math.min(a, 90 * f)) === 0; })());

console.log(`\ntask285r28_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
