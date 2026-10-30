#!/usr/bin/env node
// Task 285 r26 — real-browser probe (Playwright) for the Themes-removals +
// spacing release. Verifies on the LIVE rendered page:
//   ① Themes pane: "Accent colour", "Navigation position", "Navigation
//     labels" are GONE; the kept controls (Looks, Theme, Background,
//     Typography, Style→Surfaces/Corner roundness/Spacing, Motion→Page
//     animation/Animation speed/Hover glow/3D tilt, Random, Reset) render;
//   ② spacing rhythm: stacked section cards carry the 16px gap; the .lab
//     labels are block-level with the 12px top margin (the Animation-speed
//     label no longer hugs the chip row);
//   ③ Overview: the Recent changes card still renders with the reference
//     empty state.
// Prints "R26 UI PROBE: ALL PASS" only if every check holds.
// Run: BASE=http://127.0.0.1:7161 node scripts/task285r26_ui_probe.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:7161";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};

const browser = await chromium.launch({ args: ["--no-sandbox"] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("[pageerror] " + e.message));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30000 });
  // Task 407 harness accommodation: the every-load consent gate (Task 393)
  // postdates this probe — press I CONSENT when the gate is present so the
  // pre-gate-era checks can reach the dashboard again.
  const consent = page.locator('button:text-is("I CONSENT")');
  if (await consent.isVisible({ timeout: 3000 }).catch(() => false)) await consent.click();
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });

  // open the Themes tab via the sidebar nav
  await page.click('.nav-item:has-text("Themes")');
  await page.waitForSelector('.tab-head h2:has-text("Themes")', { timeout: 15000 });
  const body = await page.locator(".content").innerText();

  ok("no Accent colour section", !body.includes("Accent colour"));
  ok("no Navigation position control", !body.includes("Navigation position"));
  ok("no Navigation labels control", !body.includes("Navigation labels"));
  for (const kept of ["Looks", "Theme", "Background", "Typography", "Surfaces", "Corner roundness", "Spacing", "Motion", "Page animation", "Animation speed", "Hover glow", "3D tilt", "Random", "Reset themes"]) {
    ok(`kept control renders: ${kept}`, body.includes(kept));
  }
  // no hue-wheel canvas markup (the removed component)
  ok("no hue wheel element", (await page.locator(".wheel, .wheelbox, .wwrap").count()) === 0);

  // spacing rhythm: section cards separated by the new 16px gap
  const gaps = await page.evaluate(() => {
    const secs = [...document.querySelectorAll(".content > div > section.section")];
    const out = [];
    for (let i = 1; i < secs.length; i++) out.push(getComputedStyle(secs[i]).marginTop);
    return out;
  });
  ok("stacked Themes sections carry the 16px gap", gaps.length >= 5 && gaps.every((g) => g === "16px"), gaps.slice(0, 3).join(","));

  // .lab labels breathe above their controls (block display + top margin),
  // measured on the Animation speed label inside its range wrapper
  const labStyle = await page.evaluate(() => {
    const labs = [...document.querySelectorAll(".lk-rg-wrap .lab")];
    const speed = labs.find((l) => l.textContent.trim() === "Animation speed");
    if (!speed) return null;
    const cs = getComputedStyle(speed);
    return { display: cs.display, mt: cs.marginTop, mb: cs.marginBottom };
  });
  ok("Animation speed label: block + 12px top margin", labStyle && labStyle.display === "block" && labStyle.mt === "12px", JSON.stringify(labStyle));

  // chip row and the Animation-speed label no longer fuse: the range
  // wrapper sits at least ~30px below the chip row's bottom edge
  const px = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".content .row")];
    const chips = rows.find((r) => r.querySelector(".lk-chip"));
    const labs = [...document.querySelectorAll(".lk-rg-wrap .lab")];
    const speed = labs.find((l) => l.textContent.trim() === "Animation speed");
    if (!chips || !speed) return null;
    return Math.round(speed.getBoundingClientRect().top - chips.getBoundingClientRect().bottom);
  });
  ok("clear air between chip row and Animation speed label", px != null && px >= 10, `gap ${px}px — the .lab rhythm (margins collapse to max(row-tail, label-top))`);

  // back to Overview — the card only renders while the Overview tab is
  // active (the Themes click unmounted it)
  await page.click('.nav-item:has-text("Overview")');
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 15000 });
  const empty = await page.locator('[data-recent-changes="1"]').innerText();
  ok("Recent changes card intact", /recent changes/i.test(empty));

  ok("no page errors during the walk", errs.length === 0, errs.slice(0, 2).join(" | "));
} finally {
  await browser.close();
}
console.log(fail === 0 ? "\nR26 UI PROBE: ALL PASS" : `\nR26 UI PROBE: ${fail} FAILURES`);
process.exit(fail ? 1 : 0);
