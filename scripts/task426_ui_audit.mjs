// Task 426 — config UI audit for the StremioSubMaker port surfaces:
// Subtitles tab renders the 5th provider box (Subs.ro), the AI Translation
// section (provider pills, key box, workflow, targets), the dual
// EXPERIMENTAL chip; toggling the translation switch expands the block;
// zero console/page errors, zero horizontal overflow, desktop + mobile.
// Task 427 re-pin (owner orders): the AI section carries NO Experimental
// mark anywhere, sits DIRECTLY BELOW the dual-subtitles block, the
// "Delivery & sync" section and the "About track counts" paragraph are
// GONE, the workflow segmented carries all FOUR cards, and the new
// fallback/source/learn/bypass controls render; the extended language list
// (repo port) shows in the target dropdown.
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

// 3. AI Translation section present — and NO Experimental mark anywhere in
//    a section meta (Task 427: "Remove experimental tag for ai translation").
const aiHead = await page.locator('h3', { hasText: 'AI Translation' }).count();
out.checks.aiSection = aiHead === 1;
out.checks.aiExperimentalMarkGone = (await page.locator('.section-meta', { hasText: 'Experimental' }).count()) === 0;
out.checks.aiIntroExperimentalGone = !(await page.locator('p', { hasText: 'EXPERIMENTAL' }).count());

// 3b. Task 427 position: the AI section renders AFTER the dual switch and
//     BEFORE the Subtitle Type section ("Move ai translation to below of
//     dual subtitles").
out.checks.aiBelowDual = await page.evaluate(() => {
  const at = (t) => { const el = [...document.querySelectorAll('h3, .option-label')].find((n) => (n.textContent || '').includes(t)); return el ? el.getBoundingClientRect().top + window.scrollY : -1; };
  const dual = at('Dual subtitles');
  const ai = at('AI Translation');
  const type = at('Subtitle Type');
  return dual > 0 && ai > dual && type > ai;
});

// 3c. Task 427 removals: "Delivery & sync" and "About track counts" GONE.
out.checks.deliveryRemoved = (await page.locator('h3', { hasText: 'Delivery & sync' }).count()) === 0;
out.checks.trackCountsRemoved = (await page.getByText('About track counts').count()) === 0;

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
  && (await page.locator('.sub-seg-card', { hasText: 'Numbered' }).count()) === 1
  && (await page.locator('.sub-seg-card', { hasText: 'JSON' }).count()) === 1
  && (await page.locator('.sub-seg-card', { hasText: 'Timestamps' }).count()) === 1;

// 5b. Task 427 new controls render: fallback provider toggle, source
//     languages dropdown, Learn Mode toggle, bypass cache toggle.
out.checks.fallbackToggle = (await page.locator('button[aria-label="Fallback provider on/off"]').count()) === 1;
await page.locator('button[aria-label="Fallback provider on/off"]').click();
await page.waitForTimeout(400);
out.checks.fallbackPills = (await page.locator('.sub-type-card').count()) >= 11; // 11 main + fallback pills (gemini excluded)
// the secondary key box renders once a secondary provider is picked
await page.locator('.sub-type-card', { hasText: 'DeepSeek' }).last().click();
await page.waitForTimeout(400);
out.checks.fallbackKeyBox = (await page.locator('input[aria-label$="(fallback)"]').count()) >= 1;
await page.locator('button[aria-label="Fallback provider on/off"]').click(); // off again
await page.waitForTimeout(300);
out.checks.sourceDropdown = (await page.locator('button.sub-dd-box', { hasText: 'Select source languages (max 3' }).count()) === 1;
out.checks.learnToggle = (await page.locator('button[aria-label="Learn Mode on/off"]').count()) === 1;
await page.locator('button[aria-label="Learn Mode on/off"]').click();
await page.waitForTimeout(400);
out.checks.learnDropdown = (await page.locator('button.sub-dd-box', { hasText: 'Select Learn Mode languages' }).count()) === 1;
await page.locator('button[aria-label="Learn Mode on/off"]').click();
await page.waitForTimeout(300);
out.checks.bypassToggle = (await page.locator('button[aria-label="Bypass cache on/off"]').count()) === 1;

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
// Task 427: the EXTENDED language list (repo port) rides the dropdown —
// filter for a repo-only language (Acehnese) and a lowercased regional
// variant (zh-cn) — both must resolve rows from the merged table.
await page.locator('input.sub-dd-filter').first().fill('Acehnese');
await page.waitForTimeout(400);
out.checks.extendedLangAcehnese = (await page.locator('.sub-dd-row').count()) >= 1;
await page.locator('input.sub-dd-filter').first().fill('Chinese (Simplified)');
await page.waitForTimeout(400);
out.checks.extendedLangZhCn = (await page.locator('.sub-dd-row').count()) >= 1;
await page.locator('button.sub-dd-clear').first().click().catch(() => {});
await page.keyboard.press('Escape').catch(() => {});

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
  && out.checks.aiSection && out.checks.aiExperimentalMarkGone && out.checks.aiIntroExperimentalGone
  && out.checks.aiBelowDual && out.checks.deliveryRemoved && out.checks.trackCountsRemoved
  && out.checks.dualChip
  && out.checks.providerPills >= 11 && out.checks.customFieldsAppear && out.checks.geminiKeyBox
  && out.checks.testProviderBtn && out.checks.workflowSeg && out.checks.targetDropdownRows
  && out.checks.extendedLangAcehnese && out.checks.extendedLangZhCn
  && out.checks.fallbackToggle && out.checks.fallbackPills && out.checks.fallbackKeyBox
  && out.checks.sourceDropdown && out.checks.learnToggle && out.checks.learnDropdown
  && out.checks.bypassToggle
  && out.checks.horizOverflow === 0 && out.checks.mobileHorizOverflow === 0;
console.log(`UI-AUDIT: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
