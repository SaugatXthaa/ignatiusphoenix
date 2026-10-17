#!/usr/bin/env node
// Task 285 r28 — real-browser probe (Playwright) for the MOBILE TILT FIX +
// TILT DEGREES DIAL. (user: "Still mobile tilt is not working and also give
// 3D tilt degrees choose same like volume slider(more tilt or less tilt)")
//   ① bus is click-only and inert on desktop (no requestPermission);
//   ② the Motion section ships the "Tilt degrees" volume-slider row AND the
//     live "Device tilt" status row while 3D tilt is on (and only then);
//   ③ the status row tells the truth: "Waiting for motion data…" → (4s
//     grace) → "No motion sensors detected here" on desktop, flipping to
//     "Device tilt active" the moment a real/synthetic sensor event lands;
//   ④ the dial WORKS: at 90° a full pointer sweep travels ≈90° (±45), at
//     360° it travels the full r27 range (≥150° sampled);
//   ⑤ r27 engine regression: full-range monotonic pointer sweep, calibrated
//     gyro whole-pane lean, settle-to-clean-rest, no transform transition;
//   ⑥ iOS branches via a stubbed DeviceOrientationEvent.requestPermission:
//     denied → recovery text; granted → no Allow button, Low-Power grace.
// Prints "R28 UI PROBE: ALL PASS" only if every check holds.
// Run: BASE=http://127.0.0.1:7161 node scripts/task285r28_ui_probe.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:7161";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};
const ryOf = (t) => { const m = /rotateY\((-?[\d.]+)deg\)/.exec(t || ""); return m ? parseFloat(m[1]) : null; };
const setRange = (page, sel, v) => page.$eval(sel, (el, val) => {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(el, val);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, v);

// Sweep the pointer across the widest visible card; return rotateY samples.
async function sweep(page) {
  const card = await page.evaluate(() => {
    let best = null, bestA = 0;
    for (const el of document.querySelectorAll(".content .section")) {
      const r = el.getBoundingClientRect();
      if (r.bottom > innerHeight + 90 || r.top < -90) continue;
      const visTop = Math.max(r.top, 0), visBot = Math.min(r.bottom, innerHeight);
      const a = r.width * (visBot - visTop);
      if (a > bestA) { bestA = a; best = { x: r.left, y: r.top, w: r.width, h: r.height, vh: innerHeight }; }
    }
    return best;
  });
  if (!card) return { card: null, samples: [] };
  const y = Math.max(card.y + 20, Math.min(card.y + card.h / 2, Math.min(card.y + card.h - 20, card.vh - 10)));
  const inset = 8, samples = [], steps = 10;
  await page.mouse.move(card.x + inset, y);
  await page.waitForTimeout(260);
  samples.push(await page.evaluate(() => [...document.querySelectorAll(".content .section")].map((el) => el.style.transform).find(Boolean)));
  for (let i = 1; i <= steps; i++) {
    const x = card.x + inset + ((card.w - inset * 2) * i) / steps;
    await page.mouse.move(x, y);
    await page.waitForTimeout(60);
    if (i === steps) for (let j = 0; j < 4; j++) { await page.mouse.move(x + (j % 2 ? 1 : 0), y); await page.waitForTimeout(170); }
    samples.push(await page.evaluate(() => [...document.querySelectorAll(".content .section")].map((el) => el.style.transform).find(Boolean)));
  }
  return { card, samples };
}

const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  // ═══ Phase A: stock desktop Chromium ═══
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("[pageerror] " + e.message));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });

  const bus = await page.evaluate(() => {
    const G = window.__phxGyro;
    if (!G) return null;
    G.ask(); // safe no-op without want/requestPermission
    return { want: G.want, granted: G.granted, hasAsk: typeof G.ask === "function", state: G.state };
  });
  ok("gyro permission bus present (force-aware ask)", !!bus && bus.hasAsk && bus.state === null, JSON.stringify(bus));
  ok("bus inert without requestPermission (granted stays null)", !!bus && bus.granted === null);

  await page.click('.nav-item:has-text("Themes")');
  await page.waitForSelector('.tab-head h2:has-text("Themes")', { timeout: 15000 });
  await page.click('button.toggle-switch[aria-label="3D tilt"]');
  await page.waitForFunction(() => document.documentElement.dataset.lookTilt === "on", { timeout: 5000 });
  ok("data-look-tilt=on after enabling", true);

  // ── ② slider + status row appear with tilt ──
  const slider = await page.$('input[aria-label="Tilt degrees"]');
  ok("Tilt degrees slider rendered with tilt on", !!slider);
  const sliderVal = slider ? await slider.inputValue() : null;
  ok("dial defaults to 0 (r29 user order: tilt to 0 default even when on)", sliderVal === "0", `value=${sliderVal}`);
  // r29: at the shipped 0 default the cards must be FLAT — enabling tilt
  // alone moves nothing until the dial is raised.
  {
    const a0 = await sweep(page);
    const rys0 = a0.samples.map(ryOf).filter((v) => v !== null);
    const travel0 = rys0.length ? Math.max(...rys0) - Math.min(...rys0) : 0;
    ok("dial 0 = flat cards (travel ~0deg)", travel0 < 1.5, `travel=${travel0.toFixed(2)}deg`);
  }
  const statusTxt0 = await page.locator(".tilt-status").innerText().catch(() => "");
  ok("status row honest at boot: waiting for motion data", /Waiting for motion data/.test(statusTxt0), statusTxt0);
  await setRange(page, 'input[aria-label="Tilt degrees"]', "360");
  await page.waitForTimeout(300);

  // ── ⑤ pointer sweep at 360: the r27 full-range anchor ──
  const a = await sweep(page);
  ok("a visible managed card found for the sweep", !!a.card);
  const rysA = a.samples.map(ryOf).filter((v) => v !== null);
  const travelA = rysA.length ? Math.max(...rysA) - Math.min(...rysA) : 0;
  ok("FULL-RANGE travel at 360 (>=150deg)", rysA.length >= 6 && travelA >= 150, `travel=${travelA.toFixed(1)}deg`);
  let run = 1, best = 1;
  for (let i = 1; i < rysA.length; i++) { run = rysA[i] >= rysA[i - 1] - 0.6 ? run + 1 : 1; if (run > best) best = run; }
  ok("smooth monotonic ramp (longest run >= 6)", best >= 6, `${best} consecutive rises`);

  // ── ③ desktop grace: after ~4s without sensors the row says so ──
  await page.waitForTimeout(2600);
  const statusTxt1 = await page.locator(".tilt-status").innerText().catch(() => "");
  ok("desktop verdict after grace: no motion sensors (pointer/touch still work)", /No motion sensors detected here/.test(statusTxt1), statusTxt1);

  // ── ④ dial to 90 → sweep travel shrinks to ≈90° ──
  await setRange(page, 'input[aria-label="Tilt degrees"]', "90");
  await page.waitForTimeout(400);
  const b = await sweep(page);
  const rysB = b.samples.map(ryOf).filter((v) => v !== null);
  const travelB = rysB.length ? Math.max(...rysB) - Math.min(...rysB) : 0;
  ok("dial 90 shrinks the sweep (>=30deg, <=130deg)", rysB.length >= 6 && travelB >= 30 && travelB <= 130, `travel=${travelB.toFixed(1)}deg`);
  const statusTxtDial = await page.locator(".tilt-status").innerText().catch(() => "");
  ok("status row unaffected by dialing", /No motion sensors/.test(statusTxtDial), statusTxtDial);
  await setRange(page, 'input[aria-label="Tilt degrees"]', "360");

  // ── ③b a synthetic sensor event flips the row to LIVE ──
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 45, gamma: 0 })));
  await page.waitForFunction(() => window.__phxGyro.seen > 0, { timeout: 3000 });
  await page.waitForTimeout(800); // the row polls at 600ms — let it re-render
  const statusTxt2 = await page.locator(".tilt-status").innerText().catch(() => "");
  ok("status row flips LIVE on sensor data", /Device tilt active/.test(statusTxt2), statusTxt2);

  // ── ⑤b gyro regression: calibrated whole-pane lean + clean rest ──
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 90, gamma: 30 })));
  await page.waitForTimeout(800);
  const leans = await page.evaluate(() => {
    let total = 0, rxMax = 0, ryMax = 0;
    for (const el of document.querySelectorAll(".content .section")) {
      if (!el.style.transform) continue;
      total++;
      const rx = /rotateX\((-?[\d.]+)deg\)/.exec(el.style.transform), ry = /rotateY\((-?[\d.]+)deg\)/.exec(el.style.transform);
      if (rx) rxMax = Math.max(rxMax, Math.abs(parseFloat(rx[1])));
      if (ry) ryMax = Math.max(ryMax, Math.abs(parseFloat(ry[1])));
    }
    return { total, rxMax, ryMax };
  });
  ok("gyro leans every visible section", leans.total >= 2, JSON.stringify(leans));
  // r29 axis split: rotateY (left/right) still full-range from the dial —
  // gamma 30 at dial 360 → ~60°; rotateX (top/bottom) capped at the small
  // pre-360 lean (9° at the full dial) no matter the pitch.
  ok("gyro horizontal still full-range (|ry| >= 30deg)", leans.ryMax >= 30, `ryMax=${leans.ryMax.toFixed(1)}`);
  ok("gyro vertical stays a small lean (|rx| <= 9.5deg at dial 360)", leans.rxMax > 0.5 && leans.rxMax <= 9.5, `rxMax=${leans.rxMax.toFixed(1)}`);
  await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientation", { alpha: 0, beta: 45, gamma: 0 })));
  await page.waitForTimeout(1600);
  const rest = await page.evaluate(() => [...document.querySelectorAll(".content .section, .content .kpi-card")].filter((el) => el.style.transform).length);
  ok("settles back to a clean rest at neutral", rest === 0, `still tilted: ${rest}`);

  const css = await page.evaluate(() => {
    const el = document.querySelector(".content .section");
    return el ? getComputedStyle(el).transitionProperty : null;
  });
  ok("no CSS transform transition fights the engine", !!css && !/transform/.test(css), css);

  // ── ②b both r28 controls vanish when tilt turns off ──
  await page.click('button.toggle-switch[aria-label="3D tilt"]');
  await page.waitForFunction(() => document.documentElement.dataset.lookTilt !== "on", { timeout: 5000 });
  const goneSlider = await page.$('input[aria-label="Tilt degrees"]');
  const goneStatus = await page.$(".tilt-status");
  ok("slider + status row removed with tilt off", !goneSlider && !goneStatus);
  await page.click('.nav-item:has-text("Overview")');
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 15000 });
  ok("Recent changes card intact", /recent changes/i.test(await page.locator('[data-recent-changes="1"]').innerText()));
  ok("no page errors during the walk", errs.length === 0, errs.slice(0, 2).join(" | "));
  await ctx.close();

  // ═══ Phase B: iOS-style DENIED permission ═══
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await ctxB.addInitScript(() => {
    const fire = () => {};
    Object.defineProperty(DeviceOrientationEvent, "requestPermission", { value: () => Promise.resolve("denied"), configurable: true });
    window.__probeNoop = fire;
  });
  const pageB = await ctxB.newPage();
  await pageB.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await pageB.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  await pageB.click('.nav-item:has-text("Themes")');
  await pageB.waitForSelector('.tab-head h2:has-text("Themes")', { timeout: 15000 });
  await pageB.click('button.toggle-switch[aria-label="3D tilt"]');
  await pageB.waitForTimeout(600);
  const deniedState = await pageB.evaluate(() => ({ granted: window.__phxGyro.granted, asks: window.__phxGyro.asks }));
  ok("iOS-stub: enabling tilt asked for permission in-gesture", deniedState.asks >= 1 && deniedState.granted === "denied", JSON.stringify(deniedState));
  const deniedTxt = await pageB.locator(".tilt-status").innerText().catch(() => "");
  ok("iOS-stub: denied row shows the recovery steps", /Motion access was denied/.test(deniedTxt) && /Website Data/.test(deniedTxt), deniedTxt);
  await ctxB.close();

  // ═══ Phase C: iOS-style GRANTED permission ═══
  const ctxC = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  await ctxC.addInitScript(() => {
    Object.defineProperty(DeviceOrientationEvent, "requestPermission", { value: () => Promise.resolve("granted"), configurable: true });
  });
  const pageC = await ctxC.newPage();
  await pageC.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await pageC.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  await pageC.click('.nav-item:has-text("Themes")');
  await pageC.waitForSelector('.tab-head h2:has-text("Themes")', { timeout: 15000 });
  await pageC.click('button.toggle-switch[aria-label="3D tilt"]');
  await pageC.waitForTimeout(600);
  const grantedState = await pageC.evaluate(() => ({ granted: window.__phxGyro.granted, asks: window.__phxGyro.asks }));
  ok("iOS-stub: permission granted via the enabling click", grantedState.asks >= 1 && grantedState.granted === true, JSON.stringify(grantedState));
  const allowBtn = await pageC.$(".tilt-allow");
  ok("iOS-stub: no Allow button once granted", !allowBtn);
  await pageC.waitForTimeout(4400);
  const lowPowerTxt = await pageC.locator(".tilt-status").innerText().catch(() => "");
  ok("iOS-stub: granted-but-silent names Low Power Mode", /Low Power Mode can pause motion sensors/.test(lowPowerTxt), lowPowerTxt);
  await ctxC.close();
} finally {
  await browser.close();
}
console.log(fail === 0 ? "\nR28 UI PROBE: ALL PASS" : `\nR28 UI PROBE: ${fail} FAILURES`);
process.exit(fail ? 1 : 0);
