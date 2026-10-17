#!/usr/bin/env node
// Task 285 r27 — static contract suite for the TILT ENGINE rewrite.
// (user: "Gyroscope is not working fix it and also make 3D tilt can rotate
// upto 360 degree smoothly for all settings and sections. At last optimize
// and polish.")
//   ① the gyro PERMISSION BUS is module-scope, retry-capable, and the old
//     one-shot silent-ask lockout is gone;
//   ② the engine is CALIBRATED, UNCLAMPED-to-±180 (×2 mapping = 360° travel),
//     wrap-safe, and drives EVERY managed card via one damped rAF loop that
//     parks when settled (no clearing sleep that snaps parked leans flat);
//   ③ the pointer path maps edge-to-edge to ±180° (the old ±9° cap is gone)
//     and the glow radial (--mx/--my) still works with tilt off;
//   ④ CSS no longer transitions `transform` on managed cards (the rAF engine
//     owns motion) while border/background transitions survive;
//   ⑤ hygiene: will-change only while tilting, MutationObserver rescan,
//     visibility re-calibration, animation-speed coupling, cleanup resets
//     data-look-tilt and sheds inline styles;
//   ⑥ the Themes toggle descriptor carries the 360° promise and fires the
//     in-gesture permission ask.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const js = readFileSync(join(root, "public/configure.js"), "utf8");
const css = readFileSync(join(root, "public/configure.css"), "utf8");
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const has = (s, re) => re.test(s);
const not = (s, re) => !re.test(s);

console.log("① gyro permission bus (r28-updated contract: click-only ask)");
ok("module-scope __phxGyro bus exists", has(js, /window\.__phxGyro = \{\n    want: false, granted: null, state: null/));
ok("ask() defined on the bus (force-aware)", has(js, /window\.__phxGyro\.ask = \(force\) =>/));
ok("bus listens to CLICK ONLY in capture", has(js, /addEventListener\("click", \(\) => gyroAsk\(false\), \{ capture: true, passive: true \}\)/));
ok("pointerdown ask REMOVED (r28 field-killer fix)", not(js, /addEventListener\("pointerdown", gyroAsk/));
ok("deny/failure allows a throttled retry (1.5s) — r30: undecided-only path (decided states never re-ask)", has(js, /if \(!force && Date\.now\(\) - G\.lastTry < 1500\) return;/));
ok("no old one-shot lockout flag anywhere", not(js, /__phxGyroAsked/));
ok("promise rejection is retryable, not a denial", has(js, /\.catch\(\(\) => \{ G\.state = null; G\.granted = null; \}\)/));

console.log("② engine: calibration + full range + park");
ok("calibrated neutral (first stable reading)", has(js, /CALIBRATION: the first stable reading is "flat"/));
ok("no hardcoded beta−45 offset", not(js, /\(latestOrient\.beta \?\? 45\) - 45/));
ok("wrap180 shortest-arc helper", has(js, /const wrap180 = \(d\) =>/));
ok("full-range gyro mapping scaled by the Tilt degrees dial (r29 axis split)", has(js, /Math\.max\(-amp, Math\.min\(amp, dG \* hFactor\)\)/) && has(js, /Math\.max\(-vCap, Math\.min\(vCap, -dB \* vFactor\)\)/) && has(js, /const vCap = TILT_VERTICAL_CAP \* \(liveDeg \/ 360\);/));
ok("old ±35 clamp × 0.26 gain is gone", not(js, /Math\.max\(-35, Math\.min\(35,/) && not(js, /0\.26\)\.toFixed\(2\)/));
ok("no clearing sleep() anywhere in the engine", not(js, /else sleep\(\);/));
ok("damped rAF loop (frame-time normalized)", has(js, /1 - Math\.exp\(-dt \* 9 \* spd\)/));
ok("park model (no clearing sleep)", not(js, /else sleep\(\);/)) && ok("park branch keeps transforms", has(js, /else rafId = 0; \/\/ park/));
ok("desktop null orientation events ignored", has(js, /!Number\.isFinite\(beta\) && !Number\.isFinite\(gamma\)/));
ok("re-calibrates on visibility return", has(js, /visibilitychange", onVis/));
ok("responsiveness follows Animation speed (r29: live via lookDynRef)", has(js, /Number\(lookDynRef\.current\.animSpd\) \|\| 100\) \/ 100/));
ok("effect deps are [look.tilt, look.glow] (r29: slider steps ride lookDynRef — no per-step engine rebuild)", has(js, /\}, \[look\.tilt, look\.glow\]\);/));

console.log("③ pointer: full range + glow preserved");
ok("edge-to-edge maps the dialled range (px * liveDeg; r29 vertical capped)", has(js, /ptrTarget\.ry = px \* liveDeg;/) && has(js, /ptrTarget\.rx = -py \* \(vCap \* 2\);/));
ok("old ±9° pointer cap is gone", not(js, /px \* 9\)\.toFixed\(2\)/));
ok("glow radial still set on hover", has(js, /setProperty\("--mx", Math\.round\(x\) \+ "px"\)/) && has(js, /setProperty\("--my", Math\.round\(y\) \+ "px"\)/));
ok("glow-only mode still attaches pointermove", has(js, /if \(glowOn \|\| tiltOn\) document\.addEventListener\("pointermove", onMove/));
ok("pointer leave of the window releases the card", has(js, /const onLeaveWin = \(\) => \{ pointerCard = null;/));

console.log("④ CSS: the engine owns motion");
ok("data-look rule no longer transitions transform", not(css, /transition: transform \.35s cubic-bezier/));
ok("border/background transitions survive", has(css, /transition: border-color \.3s, background \.4s;/));
ok("engine note explains the removal", has(css, /transform is NO LONGER transitioned here/));

console.log("⑤ hygiene");
ok("will-change set only while actively tilting", has(js, /if \(!c\.el\.style\.willChange\) c\.el\.style\.willChange = "transform";/));
ok("will-change shed at rest and in cleanup", has(js, /if \(c\.el\.style\.willChange\) c\.el\.style\.willChange = "";/) && has(js, /el\.style\.willChange = "";\n        el\.style\.removeProperty\("--mx"\)/));
ok("rects cached in document coords", has(js, /cards\.push\(\{ el, top: r\.top \+ sy, bottom: r\.bottom \+ sy/));
ok("MutationObserver rescans pane switches", has(js, /new MutationObserver\(markDirty\)/));
ok("observer is childList-only (no self-feedback)", has(js, /mo\.observe\(contentEl, \{ childList: true, subtree: true \}\)/));
ok("heartbeat keeps the registry honest", has(js, /heart = window\.setInterval\(\(\) => \{ rectsDirty = true; \}, 1200\);/));
ok("cleanup resets data-look-tilt", has(js, /root\.dataset\.lookTilt = "off";/));
ok("cleanup sheds inline styles on managed cards", has(js, /el\.style\.removeProperty\("--my"\);/));
ok("all sections + kpi cards + summary panel managed", has(js, /\.content \.section, \.content \.kpi-card, \.content \.summary-panel/));

console.log("⑥ the Themes toggle");
ok("desc points at the Tilt degrees dial (r29 copy)", has(js, /dial the left\/right range with Tilt degrees below/) && has(js, /Starts at 0/));
ok("toggle click fires the FORCED in-gesture ask", has(js, /window\.__phxGyro\.want = true; window\.__phxGyro\.ask\(true\);/));

console.log(`\ntask285r27_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
