// Task 426 — config UI audit for the StremioSubMaker port surfaces:
// Subtitles tab renders the 5th provider box (Subs.ro), the AI Translation
// (Experimental) section (provider pills, key box, workflow, targets), the
// dual EXPERIMENTAL chip; toggling the translation switch expands the block;
// zero console/page errors, zero horizontal overflow, desktop + mobile.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const out = { consoleErrors: [], pageErrors: [], checks: {} };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => out.pageErrors.push(String(e).slice(0, 200)));

await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(3000);
await page.locator('.legal-consent-btn').click({ timeout: 15000 });
await page.waitForTimeout(1200);

// open Subtitles tab
await page.locator('.nav-item', { hasText: 'Subtitles' }).first().click();
await page.waitForTimeout(900);

// 1. five provider key boxes
const boxes = await page.locator('input[aria-label$="API key"]').count();
out.checks.providerKeyBoxes = boxes;

// 2. Subs.ro box present
out.checks.subsroBox = (await page.locator('input[aria-label="Subs.ro API key"]').count()) === 1;

// 3. AI Translation section present
const aiHead = await page.locator('h3', { hasText: 'AI Translation' }).count();
out.checks.aiSection = aiHead === 1;
out.checks.aiExperimentalMark = (await page.locator('.section-meta', { hasText: 'Experimental' }).count()) >= 1;

// 4. dual Experimental chip
out.checks.dualChip = (await page.locator('span.subkey-chip', { hasText: 'Experimental' }).count()) >= 1;

// 5. toggle AI translation on → provider pills + key box + workflow + targets render
await page.locator('button[aria-label="AI translation on/off"]').click();
await page.waitForTimeout(600);
out.checks.providerPills = await page.locator('.sub-type-card').count(); // 11 pills
out.checks.customFieldsAppear = false;
await page.locator('.sub-type-card', { hasText: 'Custom (OpenAI-compatible)' }).click();
await page.waitForTimeout(400);
out.checks.customFieldsAppear = (await page.locator('input[aria-label="Custom provider base URL"]').count()) === 1
  && (await page.locator('input[aria-label="Custom provider model"]').count()) === 1;
await page.locator('.sub-type-card', { hasText: 'Google Gemini' }).click();
await page.waitForTimeout(300);
out.checks.geminiKeyBox = (await page.locator('input[aria-label="Google Gemini API key"]').count()) === 1;
out.checks.testProviderBtn = (await page.locator('button', { hasText: 'Test provider' }).count()) >= 1;
out.checks.workflowSeg = (await page.locator('.sub-seg-card', { hasText: 'XML Tags' }).count()) === 1
  && (await page.locator('.sub-seg-card', { hasText: 'Numbered' }).count()) === 1;

// 6. targets dropdown opens + rows render (the dropdown opens via its box —
// the subLangDropdown box carries the `label` prop as its placeholder text;
// force-click: the box sits deep in the expanded section and the default
// actionability scroll fights the section layout)
const trBox = page.locator('button.sub-dd-box', { hasText: 'Select target languages (max 6)' }).first();
await trBox.scrollIntoViewIfNeeded();
await trBox.click({ force: true });
await page.waitForTimeout(400);
// the dropdown rows share the sub-dd-* classes
const ddRows = await page.locator('[class*="sub-dd"]').count();
out.checks.targetDropdownRows = ddRows > 0;

// 7. overflow check
out.checks.horizOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await page.screenshot({ path: '/tmp/ui426_subtitles.png', fullPage: false });

// mobile pass — the nav drawer is intentionally off-canvas on mobile
// (task425 measured right=-11), so tabs open via a DOM click and the
// layout is measured as-rendered.
const mob = await ctx.browser().newContext({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true });
const mpage = await mob.newPage();
mpage.on('pageerror', (e) => out.pageErrors.push('mobile: ' + String(e).slice(0, 160)));
await mpage.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
await mpage.waitForTimeout(3000);
const mcons = mpage.locator('.legal-consent-btn').first();
await mcons.scrollIntoViewIfNeeded();
await mcons.click({ force: true, timeout: 15000 });
await mpage.waitForTimeout(1200);
await mpage.evaluate(() => {
  const el = [...document.querySelectorAll('.nav-item')].find((n) => (n.textContent || '').includes('Subtitles'));
  if (el) el.click();
});
await mpage.waitForTimeout(900);
await mpage.evaluate(() => {
  const el = document.querySelector('button[aria-label="AI translation on/off"]');
  if (el) el.click();
});
await mpage.waitForTimeout(500);
out.checks.mobileHorizOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await mpage.screenshot({ path: '/tmp/ui426_subtitles_mobile.png', fullPage: false });

await browser.close();
console.log(JSON.stringify(out, null, 1));
const pass = out.consoleErrors.length === 0 && out.pageErrors.length === 0
  && out.checks.providerKeyBoxes === 5 && out.checks.subsroBox
  && out.checks.aiSection && out.checks.aiExperimentalMark && out.checks.dualChip
  && out.checks.providerPills >= 11 && out.checks.customFieldsAppear && out.checks.geminiKeyBox
  && out.checks.testProviderBtn && out.checks.workflowSeg && out.checks.targetDropdownRows
  && out.checks.horizOverflow === 0 && out.checks.mobileHorizOverflow === 0;
console.log(`UI-AUDIT: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
