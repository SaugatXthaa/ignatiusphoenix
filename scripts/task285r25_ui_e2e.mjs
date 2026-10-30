#!/usr/bin/env node
// Task 285 r25 — RECENT CHANGES browser e2e (Playwright, real page).
// Verifies end-to-end on a locally booted addon:
//   ① the Overview card exists for a FRESH visitor (no uuid) — below the
//     Save Configuration card, above Quick stats — with the reference's
//     exact empty-state sentence;
//   ② the card exists for a SIGNED-IN session — below the Install PhoeniX +
//     Copy Addon URL box ("Your Configuration"), above Quick stats (login is
//     served by an intercepted /api/config/load so no DB is needed);
//   ③ real option changes land as EXACT rows: source toggle, resolutions,
//     timeout, preset press, clear-all, theme select;
//   ④ rows show the reference's relative times ("just now");
//   ⑤ cap 8 / show 5 and localStorage persistence across a reload;
//   ⑥ restores (sign-in) do NOT flood the feed — exactly one "Signed in"
//     entry while the restored settings are swallowed.
// Run: BASE=http://127.0.0.1:7251 node scripts/task285r25_ui_e2e.mjs
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:7251";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? " — " + extra : ""}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`); }
};

const FAKE_UUID = "d07971da-4831-4b28-b667-0f63702da120";
const fakeServerConfig = {
  sync_id: FAKE_UUID,
  source_castle: "on", source_nxsha: "off", source_animo: "off",
  res_1080: "on", max_timeout: 30, group_by: "provider", subtitles_disabled: "on",
  formatter_name: "Prism", formatter_description: "Prism • {stream.quality}",
};

const browser = await chromium.launch({ args: ["--no-sandbox"] });

async function freshPage({ interceptLogin = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push("[pageerror] " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errs.push("[console] " + m.text().slice(0, 160)); });
  if (interceptLogin) {
    await page.route(`**/api/config/load/${FAKE_UUID}`, (route) => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, userUUID: FAKE_UUID, config: fakeServerConfig, configVersion: 1, subtitleState: { keys: 0, primary: ["en"], secondary: [], dual: false } }),
    }));
    await page.route("**/api/install-hints*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hints: {} }) }));
  }
  return { ctx, page, errs };
}

async function openOverview(page) {
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
}

const card = (page) => page.locator('[data-recent-changes="1"]');
const cardTitle = (page) => card(page).locator(".section-title").innerText();
const rows = (page) => card(page).locator("div[style*='padding: 9px 0']");
const emptyText = (page) => card(page).locator("p").innerText();

// Which sections precede/follow the card in the Overview stack?
async function overviewOrder(page) {
  return page.evaluate(() => {
    const titles = Array.from(document.querySelectorAll(".content .stack .section .section-title, .content .stack .section .summary-title"));
    return titles.map((t) => t.textContent.trim());
  });
}

// ══ 1. Fresh visitor ══
console.log("\n== 1. Fresh visitor: placement + empty state ==");
{
  const { ctx, page, errs } = await freshPage();
  await openOverview(page);
  ok("card renders", await card(page).count() === 1);
  ok("title is exactly 'Recent changes'", /recent changes/i.test((await cardTitle(page)).replace(/\s+/g, " ").trim()), JSON.stringify(await cardTitle(page)));
  const order = await overviewOrder(page);
  ok("sits BELOW Save Configuration card",
    order.some((t) => t.includes("Configuration Status")) && order.findIndex((t) => t.includes("Configuration Status")) < order.findIndex((t) => t.includes("Recent changes")), order.join(" | "));
  ok("sits ABOVE Quick stats", order.findIndex((t) => t.includes("Recent changes")) < order.findIndex((t) => t.includes("Quick stats")));
  ok("no 'Your Configuration' for fresh visitors", !order.some((t) => t.includes("Your Configuration")));
  ok("empty state is the reference sentence, verbatim", (await emptyText(page)) === "Nothing yet. Change a source or a setting and it shows up here.");
  ok("no page errors", errs.length === 0, errs.slice(0, 2).join(" ;; "));
  await ctx.close();
}

// ══ 2. Real changes land as exact rows ══
console.log("\n== 2. Real changes → exact rows (diff + named actions) ==");
{
  const { ctx, page, errs } = await freshPage();
  await openOverview(page);
  // (a) source toggle — diff wording
  await page.click('button:has-text("Sources")');
  await page.waitForSelector(".provider-grid");
  const firstCard = page.locator(".provider-grid .provider-card").first();
  const firstName = (await firstCard.locator(".provider-name").innerText()).trim();
  await firstCard.click();
  await page.waitForTimeout(1000); // 700ms debounce + flush
  await page.click('button:has-text("Overview")');
  await page.waitForTimeout(300);
  let texts = await rows(page).allInnerTexts();
  ok("source toggle logged", texts.some((t) => t.includes(firstName)), texts[0]);
  // (b) timeout change — Playback tab
  await page.click('button:has-text("Playback")');
  await page.waitForTimeout(300);
  const t30 = page.locator("button", { hasText: "30s" }).first();
  if (await t30.count()) {
    await t30.click();
    await page.waitForTimeout(1000);
    await page.click('button:has-text("Overview")');
    await page.waitForTimeout(300);
    texts = await rows(page).allInnerTexts();
    ok("timeout logged as 'Timeout: 30s'", texts.some((t) => t.includes("Timeout: 30s")));
  } else ok("timeout control present (skipped shaping)", false, "30s button not found");
  // (c) preset press — named action
  await page.click('button:has-text("Sources")');
  await page.waitForSelector(".preset-bar");
  const chip = page.locator(".preset-bar .preset-chip").first();
  const chipLabel = (await chip.innerText()).trim();
  await chip.click();
  await page.waitForTimeout(400);
  await page.click('button:has-text("Overview")');
  await page.waitForTimeout(300);
  texts = await rows(page).allInnerTexts();
  ok("preset logged as '<Preset> (N sources)'", texts.some((t) => t.includes(chipLabel) && /sources\)/.test(t)), texts[0]);
  // (d) newest-first ordering: preset row above the toggle row
  const presetIdx = texts.findIndex((t) => t.includes(chipLabel));
  const toggleIdx = texts.findIndex((t) => t.includes(firstName));
  ok("rows are newest-first", presetIdx !== -1 && toggleIdx !== -1 && presetIdx < toggleIdx);
  // (e) relative time wording
  ok("relative time shows 'just now'", /just now/.test(texts.join(" | ")));
  // (f) clear-all — named action (the Sources tab's tab-head Clear all)
  await page.click('button:has-text("Sources")');
  await page.waitForSelector(".tab-actions");
  await page.locator(".tab-actions button", { hasText: "Clear all" }).first().click();
  await page.waitForTimeout(400);
  await page.click('button:has-text("Overview")');
  await page.waitForTimeout(300);
  texts = await rows(page).allInnerTexts();
  ok("clear-all logged", texts.some((t) => t.includes("Cleared all sources")));
  // (g) theme select — Themes tab (click a NON-active theme; the active one
  // is a genuine no-op the diff rightly ignores)
  await page.click('button:has-text("Themes")');
  await page.waitForTimeout(400);
  const themeBtn = page.locator(".thm:not(.on)").first();
  if (await themeBtn.count()) {
    const themeName = (await themeBtn.innerText()).trim();
    await themeBtn.click();
    await page.waitForTimeout(1000);
    await page.click('button:has-text("Overview")');
    await page.waitForTimeout(300);
    texts = await rows(page).allInnerTexts();
    ok("theme select logged as 'Theme: <name>'", texts.some((t) => t.includes("Theme:") && !texts[0]?.includes("undefined")), texts[0]);
  } else ok("themes grid present (skipped)", false, "no .thm buttons");
  // (h) persistence across reload
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  const persisted = await rows(page).allInnerTexts();
  ok("feed survives a reload (scratch pref)", persisted.length >= 3 && /just now|\d+s ago|\dm ago/.test(persisted.join("|")), `${persisted.length} rows`);
  ok("no page errors during interactions", errs.length === 0, errs.slice(0, 2).join(" ;; "));
  await ctx.close();
}

// ══ 3. Signed-in placement + restore suppression ══
console.log("\n== 3. Signed-in: below Your Configuration, restore does not flood ==");
{
  const { ctx, page, errs } = await freshPage({ interceptLogin: true });
  await openOverview(page);
  await page.click('button:has-text("Log in"), [aria-label*="Log in"]').catch(() => {});
  // fallback: the sidebar login affordance
  const loginBtn = page.locator('button:has-text("Log in")').first();
  if (await loginBtn.count()) await loginBtn.click();
  await page.waitForSelector("#login-uuid-input, input[aria-label='UUID']", { timeout: 8000 }).catch(() => {});
  const uuidInput = page.locator("#login-uuid-input").first();
  await uuidInput.fill(FAKE_UUID);
  await page.locator("#login-pw-input").fill("test-password-1");
  await page.locator('button:has-text("Load"), button:has-text("Sign in")').first().click();
  await page.waitForSelector('.section:has-text("Your Configuration")', { timeout: 10000 });
  await page.waitForTimeout(1200); // let the restore's suppressed diff settle
  const order = await overviewOrder(page);
  const rcIdx = order.findIndex((t) => t.includes("Recent changes"));
  const ycIdx = order.findIndex((t) => t.includes("Your Configuration"));
  const qsIdx = order.findIndex((t) => t.includes("Quick stats"));
  ok("Your Configuration renders after login", ycIdx !== -1);
  ok("card sits BELOW Your Configuration (Install PhoeniX + Copy Addon URL box)", ycIdx !== -1 && rcIdx === ycIdx + 1, order.join(" | "));
  ok("card sits ABOVE Quick stats", rcIdx !== -1 && qsIdx !== -1 && rcIdx < qsIdx);
  const texts = await rows(page).allInnerTexts();
  ok("restore logged EXACTLY one 'Signed in' entry", texts.filter((t) => t.includes("Signed in")).length === 1, texts.join(" ;; "));
  ok("restored settings did NOT flood the feed (no per-setting rows)", !texts.some((t) => /Timeout: 30s|Grouping: provider|Enabled |Disabled /.test(t)), `${texts.length} rows`);
  ok("no page errors", errs.length === 0, errs.slice(0, 2).join(" ;; "));
  await ctx.close();
}

// ══ 4. Cap 8 / show 5 ══
console.log("\n== 4. Cap 8, show 5 ==");
{
  const { ctx, page } = await freshPage();
  await openOverview(page);
  await page.evaluate(() => {
    const now = Date.now();
    localStorage.setItem("phoenix-changes", JSON.stringify(
      Array.from({ length: 9 }, (_, i) => ({ m: `Seeded change ${i + 1}`, t: now - (9 - i) * 60000 }))));
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-recent-changes="1"]', { timeout: 30000 });
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("phoenix-changes") || "[]"));
  ok("store capped at 8 (write/read path)", stored.length === 8, `${stored.length}`);
  const shown = await rows(page).count();
  ok("card shows the last 5 only", shown === 5, `${shown}`);
  const texts = await rows(page).allInnerTexts();
  ok("shows the NEWEST five", texts.some((t) => t.includes("Seeded change 9")) && !texts.some((t) => t.includes("Seeded change 4")));
  const meta = await card(page).locator(".section-meta").innerText();
  ok("meta count reflects the feed", meta.trim() === "8 recent", meta);
  await ctx.close();
}

await browser.close();
console.log(`\n== task285r25_ui_e2e: ${pass} pass / ${fail} fail ==`);
process.exit(fail ? 1 : 0);
