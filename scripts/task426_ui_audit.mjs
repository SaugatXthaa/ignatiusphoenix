// Task 426 — config UI audit for the StremioSubMaker port surfaces.
// Task 428 re-pin (owner orders): the AI Translation section carries the
// REMOVED detail groups as functionally absent (model override, fallback
// provider pair, four-workflow selector, source/target language fields,
// Learn Mode, bypass cache); a "Multiple providers" tick box turns the
// provider grid into multi-select and every picked provider gets its own
// API key box BELOW the first one (the 5-box style), each with a live Test
// verdict; the AI section is a SIBLING card (no longer nested inside the
// Languages card — the box-fitting complaint); the extended language list
// rides the Languages primary dropdown; zero console/page errors, zero
// horizontal overflow, and no section card clips its content, desktop +
// mobile.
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

// 1. five provider key boxes (AI boxes only exist once AI is toggled on —
//    measured before that, so the count is exactly the Providers section's)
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

// 3b. position: the AI section renders AFTER the dual switch and BEFORE the
//     Subtitle Type section — and it is a SIBLING card, not nested inside
//     the Languages section (Task 428 box-fitting fix).
out.checks.aiBelowDual = await page.evaluate(() => {
  const at = (t) => { const el = [...document.querySelectorAll('h3, .option-label')].find((n) => (n.textContent || '').includes(t)); return el ? el.getBoundingClientRect().top + window.scrollY : -1; };
  const dual = at('Dual subtitles');
  const ai = at('AI Translation');
  const type = at('Subtitle Type');
  return dual > 0 && ai > dual && type > ai;
});
out.checks.aiSiblingNotNested = await page.evaluate(() => {
  const ai = [...document.querySelectorAll('.section')].find((n) => (n.querySelector('.section-title')?.textContent || '').includes('AI Translation'));
  const langs = [...document.querySelectorAll('.section')].find((n) => (n.querySelector('.section-title')?.textContent || '').trim() === 'Languages');
  return !!ai && !!langs && ai.parentElement === langs.parentElement;
});

// 3c. Task 427/428 removals: "Delivery & sync", "About track counts" and the
//     Task-428 detail groups GONE.
out.checks.deliveryRemoved = (await page.locator('h3', { hasText: 'Delivery & sync' }).count()) === 0;
out.checks.trackCountsRemoved = (await page.getByText('About track counts').count()) === 0;

// 4. dual Experimental chip
out.checks.dualChip = (await page.locator('span.subkey-chip', { hasText: 'Experimental' }).count()) >= 1;

// 5. toggle AI translation on → pills + the Multiple-providers tick + the
//    primary key box render; the removed detail groups stay absent.
await page.locator('button[aria-label="AI translation on/off"]').click();
await page.waitForTimeout(600);
const aiSec = page.locator('.section').filter({ has: page.locator('h3', { hasText: 'AI Translation' }) });
out.checks.providerPills = await aiSec.locator('.sub-type-card').count(); // 11 pills
out.checks.multiTick = (await page.locator('input[aria-label="Multiple AI providers"]').count()) === 1;
out.checks.modelOverrideGone = (await page.locator('input[aria-label="AI model override"]').count()) === 0;
out.checks.fallbackGone = (await page.locator('button[aria-label="Fallback provider on/off"]').count()) === 0;
out.checks.workflowSegGone = (await aiSec.locator('.sub-seg-card').count()) === 0; // HI/Platform seg cards elsewhere are legit
out.checks.sourceDropdownGone = (await page.locator('button.sub-dd-box', { hasText: 'Select source languages' }).count()) === 0;
out.checks.targetDropdownGone = (await page.locator('button.sub-dd-box', { hasText: 'Select target languages' }).count()) === 0;
out.checks.learnGone = (await page.locator('button[aria-label="Learn Mode on/off"]').count()) === 0;
out.checks.bypassGone = (await page.locator('button[aria-label="Bypass cache on/off"]').count()) === 0;

// 5b. the primary provider's key box (gemini default) + its live Test button.
out.checks.geminiKeyBox = (await page.locator('input[aria-label="Google Gemini API key"]').count()) === 1;
out.checks.testProviderBtn = (await page.locator('button', { hasText: 'Test provider' }).count()) === 1;

// 5c. custom provider keeps its URL + model fields (in-box).
await page.locator('.sub-type-card', { hasText: 'Custom (OpenAI-compatible)' }).click();
await page.waitForTimeout(400);
out.checks.customFieldsAppear = (await page.locator('input[aria-label="Custom provider base URL"]').count()) === 1
  && (await page.locator('input[aria-label="Custom provider model"]').count()) === 1;
await page.locator('.sub-type-card', { hasText: 'Google Gemini' }).click();
await page.waitForTimeout(300);

// 6. the Multiple-providers TICK: pills multi-select; an API key box per
//    extra picked provider appears BELOW the first one; each carries its own
//    Test button; unticking clears the extras.
await page.locator('input[aria-label="Multiple AI providers"]').check({ force: true });
await page.waitForTimeout(300);
await page.locator('.sub-type-card', { hasText: 'DeepSeek' }).click();
await page.waitForTimeout(250);
await page.locator('.sub-type-card', { hasText: 'Mistral' }).click();
await page.waitForTimeout(250);
out.checks.multiPillsActive = (await aiSec.locator('.sub-type-card.is-active').count()) === 3; // gemini + deepseek + mistral
const boxOrder = await page.evaluate(() => [...document.querySelectorAll('input[aria-label$="API key"]')]
  .filter((el) => el.closest('.section') && (el.closest('.section').querySelector('.section-title')?.textContent || '').includes('AI Translation'))
  .map((el) => el.getAttribute('aria-label')));
out.checks.keyBoxesBelowFirst = JSON.stringify(boxOrder) === JSON.stringify(['Google Gemini API key', 'DeepSeek API key', 'Mistral API key']);
out.checks.failoverLabels = (await aiSec.locator('span', { hasText: '(failover)' }).count()) === 2;
out.checks.perBoxTestButtons = (await aiSec.locator('button', { hasText: 'Test provider' }).count()) === 3;
out.checks.metaProviderCount = (await page.locator('.section-meta', { hasText: '3 providers' }).count()) === 1;
await page.locator('input[aria-label="Multiple AI providers"]').uncheck({ force: true });
await page.waitForTimeout(300);
out.checks.untickClearsExtras = (await aiSec.locator('.sub-type-card.is-active').count()) === 1
  && (await aiSec.locator('button', { hasText: 'Test provider' }).count()) === 1;

// 7. the EXTENDED language list (repo port) rides the PRIMARY dropdown now
//    (the AI target dropdown is gone — the Languages selections drive the AI).
//    The first sub-dd-box in the tab IS the primary dropdown (order:
//    primary → secondary); its panel carries the aria-label "Select primary
//    languages" — verify that before filtering.
const pBox = page.locator('button.sub-dd-box').first();
await pBox.scrollIntoViewIfNeeded();
await pBox.click({ force: true });
await page.waitForTimeout(400);
out.checks.primaryPanel = (await page.locator('.sub-dd-panel[aria-label="Select primary languages"]').count()) === 1;
await page.locator('input.sub-dd-filter').first().fill('Acehnese');
await page.waitForTimeout(400);
out.checks.extendedLangAcehnese = (await page.locator('.sub-dd-row').count()) >= 1;
await page.locator('input.sub-dd-filter').first().fill('Chinese (Simplified)');
await page.waitForTimeout(400);
out.checks.extendedLangZhCn = (await page.locator('.sub-dd-row').count()) >= 1;
await page.locator('button.sub-dd-clear').first().click().catch(() => {});
await page.keyboard.press('Escape').catch(() => {});
await pBox.click({ force: true }).catch(() => {}); // toggle the panel closed
await page.waitForTimeout(400);

// 8. overflow + clip checks (the Task-428 complaint: "the section below AI
//    translation is not fitting in the box, some of them are not visible").
out.checks.horizOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
out.checks.noSectionClips = await page.evaluate(() => {
  const bad = [];
  for (const s of document.querySelectorAll('.section')) {
    // an OPEN language dropdown is an overlay DESIGNED to overhang its card
    if (s.querySelector('.sub-dd-panel')) continue;
    // a card must never hide its own content: scrollHeight may exceed
    // clientHeight only by sub-pixel rounding
    if (s.scrollHeight > s.clientHeight + 2) bad.push((s.querySelector('.section-title')?.textContent || 'section').trim().slice(0, 24));
  }
  return bad;
});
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
await mpage.evaluate(() => {
  const tick = document.querySelector('input[aria-label="Multiple AI providers"]');
  if (tick) tick.click();
});
await mpage.waitForTimeout(500);
out.checks.mobileHorizOverflow = await mpage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
out.checks.mobileNoSectionClips = await mpage.evaluate(() => {
  let bad = 0;
  for (const s of document.querySelectorAll('.section')) if (s.scrollHeight > s.clientHeight + 2) bad++;
  return bad;
});
await mpage.screenshot({ path: '/tmp/ui426_subtitles_mobile.png', fullPage: false });

await browser.close();
console.log(JSON.stringify(out, null, 1));
const c = out.checks;
const pass = out.consoleErrors.length === 0 && out.pageErrors.length === 0
  && c.providerKeyBoxes === 5 && c.subsroBox
  && c.aiSection && c.aiExperimentalMarkGone && c.aiIntroExperimentalGone
  && c.aiBelowDual && c.aiSiblingNotNested && c.deliveryRemoved && c.trackCountsRemoved
  && c.dualChip
  && c.providerPills >= 11 && c.multiTick && c.modelOverrideGone && c.fallbackGone
  && c.workflowSegGone && c.sourceDropdownGone && c.targetDropdownGone && c.learnGone && c.bypassGone
  && c.geminiKeyBox && c.testProviderBtn && c.customFieldsAppear
  && c.multiPillsActive && c.keyBoxesBelowFirst && c.failoverLabels && c.perBoxTestButtons
  && c.metaProviderCount && c.untickClearsExtras
  && c.primaryPanel && c.extendedLangAcehnese && c.extendedLangZhCn
  && c.horizOverflow === 0 && c.noSectionClips.length === 0
  && c.mobileHorizOverflow === 0 && c.mobileNoSectionClips === 0;
console.log(`UI-AUDIT: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
