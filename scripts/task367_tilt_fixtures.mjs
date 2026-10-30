#!/usr/bin/env node
// ═══ Task 367 — 3D tilt recalibration + motion-data readiness ═══════════
// Batteries (against the SOURCE files; the calibrator is extracted and eval'd
// so the fixtures test the SHIPPED code, not a copy):
//   A. createGyroCalibrator (pure): stable-pair lock skips garbage first
//      samples; pair tolerance/window; spike rejection; the guarded `first`
//      post-lock event; steady-hold re-baseline after 4s of ±2° stillness;
//      movement resets the stillness episode; invalidate/relock; null-event
//      fallbacks; rebaseMin no-op when the hold already IS neutral.
//   B. Engine wiring (regex on configure.js): engine uses the calibrator,
//      the pegged-start guard re-locks flat, onVis invalidates + flattens,
//      no `let neutral = null` first-event lock remains.
//   C. Bus wiring: the recorded-GRANT once-per-page-load silent
//      revalidation (force-only, single-shot), LS-denied still never calls,
//      revalidated flag initialized.
//   D. Status row: grace keys on the row's own mount age (no `old` escape
//      that showed "Waiting for motion data…" forever), honest no-data copy
//      retained, waiting line retained for the first 4s.
//   E. Fallback timer: devicemotion arms on seen FRESHNESS, not truthiness.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const JS = readFileSync(path.join(ROOT, "public/configure.js"), "utf8");

let pass = 0, fail = 0;
const t = (name, ok, extra) => {
  if (ok) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${extra ? " — " + extra : ""}`); }
};

// ── harness: extract + eval createGyroCalibrator from the shipped file ────
function extractCalibrator() {
  const start = JS.indexOf("// ═══ Task 367 GYRO CALIBRATOR");
  const end = JS.indexOf("// ════ r28 GYRO PERMISSION BUS");
  if (start < 0 || end < 0 || end <= start) throw new Error("calibrator markers not found");
  const code = JS.slice(start, end);
  return new Function(`${code}; return createGyroCalibrator;`)();
}
const createGyroCalibrator = extractCalibrator();

// ── A. calibrator pure tests ──────────────────────────────────────────────
console.log("A. createGyroCalibrator");
{
  const c = createGyroCalibrator();
  // garbage first sample must NOT calibrate
  let r1 = c.feed(0, 0, 1000);
  t("garbage first event does not lock", r1.locked === false, JSON.stringify(r1));
  // stable pair at the user's real hold locks to THAT hold
  let r2 = c.feed(62, 8, 1030);
  let r3 = c.feed(62, 8, 1060);
  t("stable pair locks", r3.locked === true && !c.neutral === false, JSON.stringify({ r2, r3 }));
  t("neutral equals the stable hold, not the garbage", c.neutral.beta === 62 && c.neutral.gamma === 8, JSON.stringify(c.neutral));
  // the event AFTER the lock is the guarded `first`, exactly once
  const r4 = c.feed(62, 8, 1090);
  const r5 = c.feed(62, 8, 1120);
  t("first flag on the post-lock event only", r4.first === true && r5.first === false, JSON.stringify({ r4, r5 }));
}

{
  // pair tolerance: two events 5° apart never lock
  const c = createGyroCalibrator();
  c.feed(62, 8, 1000);
  const r = c.feed(67, 8, 1030);
  t("pair tolerance 3° — 5° apart does not lock", r.locked === false, JSON.stringify(r));
}

{
  // pair window: identical events >400ms apart never lock
  const c = createGyroCalibrator();
  c.feed(62, 8, 1000);
  const r = c.feed(62, 8, 1500);
  t("pair window 400ms — late twin does not lock", r.locked === false, JSON.stringify(r));
}

{
  // spike between twins is rejected as the candidate
  const c = createGyroCalibrator();
  c.feed(62, 8, 1000);
  c.feed(95, 50, 1030); // spike becomes the new candidate
  c.feed(62, 8, 1060);  // outside tol vs spike → candidate back to the hold
  const r = c.feed(62, 8, 1090);
  t("spike rejected — lock lands on the stable hold", r.locked && c.neutral.beta === 62 && c.neutral.gamma === 8, JSON.stringify(c.neutral));
}

{
  // steady-hold re-baseline: a ±2°-still reading for 4s becomes neutral
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030); // lock at the login-dialog hold
  c.feed(62, 8, 1200);                       // user changed hold (episode anchor resets)
  let rebased = null;
  for (let ms = 1230; ms <= 5400; ms += 30) {
    const r = c.feed(62.5, 8.4, ms);
    if (r.rebase) { rebased = r; break; }
  }
  t("steady hold re-bases after 4s", !!rebased && c.neutral.beta === 62.5 && c.neutral.gamma === 8.4, JSON.stringify({ rebased, neutral: c.neutral }));
}

{
  // active tilting never re-bases: the band keeps breaking
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030);
  let rebased = false;
  let ms = 1200, g = 8;
  while (ms <= 6000) {
    g += 1.5; // constant motion — outside the ±2° band every event
    const r = c.feed(62, ((g % 40) + 40) % 40, ms);
    if (r.rebase) { rebased = true; break; }
    ms += 30;
  }
  t("constant motion never re-bases mid-gesture", !rebased);
}

{
  // hold identical to neutral stays a no-op (rebaseMin)
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030);
  let rebased = false;
  for (let ms = 1200; ms <= 6000; ms += 30) {
    const r = c.feed(35.1, 0.1, ms); // within 0.3° of neutral
    if (r.rebase) { rebased = true; break; }
  }
  t("hold already equal to neutral never re-bases", !rebased);
}

{
  // movement resets the stillness episode: the re-base is DELAYED by a full
  // stillMs after the twitch — never immediate
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030);
  for (let ms = 1200; ms <= 5000; ms += 30) c.feed(62.5, 8.4, ms); // 3.8s still (no rebase yet: 5000-1200 < 4000)
  c.feed(70, 20, 5030);                                            // twitch resets the anchor
  let early = null, late = null;
  for (let ms = 5060; ms <= 9800; ms += 30) {
    const r = c.feed(62.5, 8.4, ms);
    if (r.rebase) { if (ms < 5030 + 4000) early = ms; else late = ms; break; }
  }
  t("twitch delays the re-base by a full stillMs", early === null, `re-based ${early}ms after the twitch`);
  t("delayed re-base still lands after the new episode matures", late !== null, "no re-base even after 4s of renewed stillness");
}

{
  // invalidate clears everything (visibility return)
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030);
  c.invalidate();
  const r = c.feed(35, 0, 1200);
  t("invalidate forces a fresh stable pair", r.locked === false && c.neutral === null, JSON.stringify(r));
}

{
  // relock hard-locks and re-arms the guard
  const c = createGyroCalibrator();
  c.feed(35, 0, 1000); c.feed(35, 0, 1030);
  c.relock(85, 75);
  t("relock sets neutral immediately", c.neutral.beta === 85 && c.neutral.gamma === 75, JSON.stringify(c.neutral));
  const r = c.feed(85, 75, 1100);
  t("relock re-arms the guarded first event", r.first === true && r.locked === true, JSON.stringify(r));
}

{
  // non-finite readings fall back (desktop null events never lock a NaN neutral)
  const c = createGyroCalibrator();
  c.feed(NaN, NaN, 1000);
  const r = c.feed(NaN, NaN, 1030);
  t("null-event fallback (45,0) locks safely", r.locked && c.neutral.beta === 45 && c.neutral.gamma === 0, JSON.stringify(c.neutral));
}

// ── B. engine wiring ──────────────────────────────────────────────────────
console.log("B. engine wiring");
t("engine constructs the calibrator", JS.includes("const calibrator = createGyroCalibrator();"));
t("engine feeds the calibrator and bails while unlocked", /const res = calibrator\.feed\(beta, gamma, Date\.now\(\)\);\s*\n\s*if \(!res\.locked\) return;/m.test(JS));
t("pegged-start guard re-locks flat", /res\.first && amp > 0\.5 && Math\.abs\(rawRy\) >= amp - 0\.01[\s\S]{0,200}calibrator\.relock\(/m.test(JS));
t("onVis invalidates + flattens held targets", /calibrator\.invalidate\(\); gyroTarget\.ry = 0; gyroTarget\.rx = 0;/.test(JS));
t("no first-event lock remains in the ENGINE (calibrator's own closure excluded)", (() => {
  const engineStart = JS.indexOf("// ── gyro: calibrated, wrap-safe, range scaled by Themes");
  const engineEnd = JS.indexOf("const onOrient = (e) => applyGyroAngles");
  if (engineStart < 0 || engineEnd < 0) return false;
  const engine = JS.slice(engineStart, engineEnd);
  return !engine.includes("let neutral = null") && !engine.includes("if (!neutral) {");
})())
t("vertical cap constant untouched (r31 contract)", JS.includes("const TILT_VERTICAL_CAP = 20;"));

// ── C. bus wiring (once-per-page-load silent revalidation) ────────────────
console.log("C. gyro permission bus");
t("revalidated flag initialized on the bus", JS.includes("revalidated: false, // Task 367"));
t("recorded GRANT revalidates once per load, force-only", /if \(G\.granted === true\) \{\s*\n\s*if \(!force \|\| G\.revalidated\) return;\s*\n\s*G\.revalidated = true;\s*\n\s*\} else if \(G\.granted === "denied"\) return;/m.test(JS));
t("enabling gesture still fires the in-gesture ask", /window\.__phxGyro\.ask\(true\)/.test(JS));
t("r30 LS record boot-restore untouched", JS.includes("phoenix-motion-perm"));

// ── D. status row ─────────────────────────────────────────────────────────
console.log("D. tilt status row");
t("grace keys on the row mount age (no `old` escape)", /const graceOver = Date\.now\(\) - mountedAt\.current > 4000;/.test(JS));
t("stale-`old` variable removed", !/const old = !!G\.seen;/.test(JS));
t("waiting line kept for the first 4s", JS.includes('"Waiting for motion data…"'));
t("honest no-data copy kept", JS.includes("Low Power Mode can pause motion sensors"));
t("denied recovery copy kept", JS.includes("Motion access was denied for this site"));
t("allow-motion button kept", JS.includes("Allow motion access"));

// ── E. devicemotion fallback freshness ────────────────────────────────────
console.log("E. motion fallback");
t("fallback arms on seen FRESHNESS not truthiness", /if \(!\(SG && SG\.seen && Date\.now\(\) - SG\.seen < 3000\)\)/.test(JS));
t("fallback timer stays 1200ms", /motionTimer = window\.setTimeout\(\(\) => \{\s*\n\s*const SG = window\.__phxGyro;/.test(JS));

console.log(`\ntask367 tilt fixtures: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
