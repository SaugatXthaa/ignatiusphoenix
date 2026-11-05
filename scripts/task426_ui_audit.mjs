// Task 426 — config UI audit for the StremioSubMaker port surfaces.
// Task 428 re-pin (owner orders): the AI Translation section carries the
// REMOVED detail groups as functionally absent (model override, fallback
// provider pair, four-workflow selector, source/target language fields,
// bypass cache); a "Multiple providers" tick box turns the provider grid
// into multi-select and every picked provider gets its own API key box
// BELOW the first one (the 5-box style), each with a live Test verdict; the
// AI section is a SIBLING card (no longer nested inside the Languages card
// — the box-fitting complaint); the extended language list rides the
// Languages primary dropdown; zero console/page errors, zero horizontal
// overflow, and no section card clips its content, desktop + mobile.
// Task 429 re-pin (owner orders): Learn Mode RETURNS under the Secondary
// language — the toggle is INVISIBLE until AI translation is enabled, then
// it renders between the Secondary dropdown and the Dual row, and toggling
// it on reveals the learn-language chooser. The standing explanation
// paragraphs are REMOVED (tab-head keyless line, Providers intro, Built-in
// keyless box, dual-mode notes, the Task-424 placement note, the zero-keys
// blue notice, the AI intro, the AI keys/rate-limit footer) while the dual
// Live Preview and every control/tooltip stay.
import { chromium } from '/home/z/.npm-global/lib/node_modules/playwright/index.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
const out = { consoleErrors: [], pageErrors: [], checks: {} };
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 200)); });
// Task 473: name the failing request — a bare "Failed to load resource: 429"
// line cannot be triaged (esm.sh CDN burst-limit vs an app endpoint).
page.on('response', (r) => { if (r.status() >= 400) out.consoleErrors.push(`[http ${r.status()}] ${r.url().slice(0, 180)}`); });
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

// 3b-429. LEARN GATING (owner: "after they enable ai translation then only
//     show that settings to toggle on for learn mode and show the language
//     choose option"): with AI translation still OFF the learn toggle does
//     not exist anywhere on the tab.
out.checks.learnGatedOff = (await page.locator('button[aria-label="Learn mode on/off"]').count()) === 0;

// 3c. Task 427/428 removals + the Task-429 explanation sweep: "Delivery &
//     sync", "About track counts", the Task-428 detail groups and ALL the
//     standing explanation paragraphs GONE.
out.checks.deliveryRemoved = (await page.locator('h3', { hasText: 'Delivery & sync' }).count()) === 0;
out.checks.trackCountsRemoved = (await page.getByText('About track counts').count()) === 0;
out.checks.explainParagraphsGone = await page.evaluate(() => {
  const needles = [
    'Built-in keyless layers are ALWAYS on',
    'Every provider below is integrated directly',
    'Built-in keyless layers (always on):',
    'Dual mode is on —',
    'Dual mode is off —',
    'Where to find it: Nuvio renders',
    'No API keys set — the built-in keyless layers',
    'entries to the subtitle picker: pick one, wait',
    'rate-limited (2 per install concurrently, 6 per server)',
  ];
  const body = document.body.innerText;
  return needles.filter((n) => body.includes(n));
});

// 4. dual Experimental chip — RETIRED (owner order, task 462 session): the
// mark is gone from the manifest title, the picker labels and this dashboard
// chip. The pin is inverted to the mark-ABSENCE contract (same shape as the
// aiExperimentalMarkGone pins).
out.checks.dualChipGone = (await page.locator('span.subkey-chip', { hasText: 'Experimental' }).count()) === 0;

// 5. toggle AI translation on → pills + the Multiple-providers tick + the
//    primary key box render; the removed detail groups stay absent; the
//    LEARN MODE toggle now appears under the Secondary language (429).
await page.locator('button[aria-label="AI translation on/off"]').click();
await page.waitForTimeout(600);
const aiSec = page.locator('.section').filter({ has: page.locator('h3', { hasText: 'AI Translation' }) });
out.checks.providerPills = await aiSec.locator('.sub-type-card').count(); // 11 pills
out.checks.multiTick = (await page.locator('input[aria-label="Multiple AI providers"]').count()) === 1;
out.checks.modelOverrideGone = (await page.locator('input[aria-label="AI model override"]').count()) === 0;
out.checks.fallbackGone = (await page.locator('button[aria-label="Fallback provider on/off"]').count()) === 0;
out.checks.workflowSegGone = (await aiSec.locator('.sub-seg-card').count()) === 0; // HI/Platform seg cards elsewhere are legit
out.checks.sourceDropdownGone = (await page.locator('button.sub-dd-box', { hasText: 'Select source languages' }).count()) === 0;
// Task 433: the target dropdown is BACK with its "(max 6)" label (present/
// open/cap checks live in the 5a block below) — so the OLD Task-432-era
// "(max 3)" label must be GONE: no stale label may linger.
out.checks.targetDropdownGone = (await page.locator('button.sub-dd-box', { hasText: 'Select target languages (max 3)' }).count()) === 0;
out.checks.bypassGone = (await page.locator('button[aria-label="Bypass cache on/off"]').count()) === 0;

// 5a-429. the LEARN block: appears once AI is on, sits INSIDE the Languages
//     card between the Secondary dropdown and the Dual row; toggling it on
//     reveals the learn-language chooser (same alphabetical panel).
out.checks.learnToggleAppearsAfterAiOn = (await page.locator('button[aria-label="Learn mode on/off"]').count()) === 1;
out.checks.learnBetweenSecondaryAndDual = await page.evaluate(() => {
  // the labels carry the "?" help icon inside, so match by substring
  const at = (t) => { const el = [...document.querySelectorAll('.option-label')].find((n) => (n.textContent || '').includes(t)); return el ? el.getBoundingClientRect().top + window.scrollY : -1; };
  const sec = at('Secondary language'); const learn = at('Learn mode'); const dual = at('Dual subtitles');
  return sec > 0 && learn > sec && dual > learn;
});
await page.locator('button[aria-label="Learn mode on/off"]').click();
await page.waitForTimeout(400);
out.checks.learnChooserAppears = (await page.locator('button.sub-dd-box', { hasText: 'Select learn languages' }).count()) === 1;
// 5a-431 (owner: "Keep the learn mode in same level of the secondary language
// and dual mode, its too inside"): the inset is GONE — the learn option-row
// sits at the SAME left edge as the Dual subtitles row (delta 0) and the
// chooser is the SAME option-block pattern as the Primary/Secondary language
// blocks (label + sub-dd-box inside one block).
out.checks.learnInsetVsDual = await page.evaluate(() => {
  const rowOf = (t) => [...document.querySelectorAll('.option-row')].find((n) => (n.textContent || '').includes(t));
  const learn = rowOf('Learn mode'); const dual = rowOf('Dual subtitles');
  if (!learn || !dual) return -1;
  return Math.round(learn.getBoundingClientRect().left - dual.getBoundingClientRect().left);
});
// 5a-431b: the learn row also sits at the SAME left edge as the Secondary
// language block's label (the owner's "same level of the secondary language").
out.checks.learnLevelVsSecondary = await page.evaluate(() => {
  const lbl = (t) => [...document.querySelectorAll('.option-label')].find((n) => (n.textContent || '').includes(t));
  const sec = lbl('Secondary language'); const learn = lbl('Learn mode');
  if (!sec || !learn) return -1;
  return Math.round(learn.getBoundingClientRect().left - sec.getBoundingClientRect().left);
});
out.checks.learnRowAndBlockPattern = await page.evaluate(() => {
  const learnRow = [...document.querySelectorAll('.option-row')].find((n) => (n.textContent || '').includes('Learn mode'));
  const wrap = learnRow?.parentElement;
  const block = wrap?.querySelector(':scope > .option-block');
  return !!learnRow && !!block && !!block.querySelector('.sub-dd-box') && !!block.querySelector('.option-label');
});
await page.locator('button.sub-dd-box', { hasText: 'Select learn languages' }).click({ force: true });
await page.waitForTimeout(400);
out.checks.learnPanelOpens = (await page.locator('.sub-dd-panel[aria-label="Select learn languages"]').count()) === 1;
await page.locator('input.sub-dd-filter').last().fill('Korean');
await page.waitForTimeout(400);
await page.locator('.sub-dd-panel[aria-label="Select learn languages"] .sub-dd-row', { hasText: 'Korean' }).first().click({ force: true });
await page.waitForTimeout(300);
out.checks.learnRowTicks = (await page.locator('.sub-dd-row.is-selected, .sub-dd-row .sub-dd-tick').count()) >= 1;
// close the learn panel via its backdrop — driven through the DOM (the
// overlay's own onClick; a raw Playwright force-click misses the React handler).
await page.evaluate(() => document.querySelector('.sub-dd-backdrop')?.click());
await page.waitForTimeout(300);
// 5a-429 cleanup: learn back off for the rest of the run.
await page.locator('button[aria-label="Learn mode on/off"]').click();
await page.waitForTimeout(300);

// 5a-431. the AI languages DISPLAY (owner: "check if the ai languages are
//     showing or not if users choose the primary and secondary Language …
//     Make sure primary and secondary language choosing options works also
//     for the ai translation languages"): the AI section meta shows the
//     derived targets live — the ['en'] fallback with nothing picked, then
//     flipping to the picked secondary language (the merge contract: the
//     Languages picks drive the AI directions).
out.checks.aiMetaFallbackEn = (await aiSec.locator('.section-meta', { hasText: '→ English' }).count()) === 1;
const sBox = page.locator('button.sub-dd-box').nth(1); // primary → secondary order
await sBox.scrollIntoViewIfNeeded();
await sBox.click({ force: true });
await page.waitForTimeout(400);
out.checks.secondaryPanel = (await page.locator('.sub-dd-panel[aria-label="Select secondary languages"]').count()) === 1;
await page.locator('.sub-dd-panel[aria-label="Select secondary languages"] input.sub-dd-filter').fill('Korean');
await page.waitForTimeout(400);
await page.locator('.sub-dd-panel[aria-label="Select secondary languages"] .sub-dd-row', { hasText: 'Korean' }).first().click({ force: true });
await page.waitForTimeout(300);
out.checks.aiMetaFollowsSecondary = (await aiSec.locator('.section-meta', { hasText: '→ Korean' }).count()) === 1;
// restore: untick Korean, close the panel — clean state for 5b.
await page.locator('.sub-dd-panel[aria-label="Select secondary languages"] .sub-dd-row', { hasText: 'Korean' }).first().click({ force: true });
await page.waitForTimeout(200);
await page.evaluate(() => document.querySelector('.sub-dd-backdrop')?.click());
await page.waitForTimeout(300);

// 5a-432/433. the EXPLICIT target picks (owner, Task 433: "Make target
//     language upto 6 languages for ai language translation"): the Target
//     languages block renders ONLY while AI translation is on, picks up to
//     6, the 7th pick is REFUSED, and the meta shows the picks (the
//     override face — first 4 names + '+N more' at 5+).
const tBox = page.locator('button.sub-dd-box', { hasText: 'Select target languages (max 6)' });
out.checks.targetDropdownPresent = (await tBox.count()) === 1;
await tBox.scrollIntoViewIfNeeded();
await tBox.click({ force: true });
await page.waitForTimeout(400);
out.checks.targetPanelOpens = (await page.locator('.sub-dd-panel[aria-label="Select target languages (max 6)"]').count()) === 1;
const pickTarget = async (name) => {
  await page.locator('.sub-dd-panel[aria-label="Select target languages (max 6)"] input.sub-dd-filter').fill(name);
  await page.waitForTimeout(350);
  await page.locator('.sub-dd-panel[aria-label="Select target languages (max 6)"] .sub-dd-row', { hasText: name }).first().click({ force: true });
  await page.waitForTimeout(250);
};
await pickTarget('Japanese');
await pickTarget('Arabic');
await pickTarget('French');
await pickTarget('German');
await pickTarget('Hindi');
await pickTarget('Spanish');
out.checks.targetMetaFollowsPicks = (await aiSec.locator('.section-meta', { hasText: '→ Japanese, Arabic, French, German +2 more' }).count()) === 1;
await pickTarget('Korean'); // the 7th pick — must be REFUSED (cap 6)
out.checks.targetCap6 = (await aiSec.locator('.section-meta', { hasText: '→ Japanese, Arabic, French, German +2 more' }).count()) === 1
  && (await aiSec.locator('.section-meta', { hasText: 'Korean' }).count()) === 0;
await page.locator('.sub-dd-panel[aria-label="Select target languages (max 6)"] button.sub-dd-clear').click({ force: true }).catch(() => {});
await page.waitForTimeout(250);
out.checks.targetClearRestoresDerivation = (await aiSec.locator('.section-meta', { hasText: '→ English' }).count()) === 1;
await page.evaluate(() => document.querySelector('.sub-dd-backdrop')?.click());
await page.waitForTimeout(300);

// 5b-429. dual ON: the Live Preview STAYS (a styling demo, not an
//     explanation) while every state note stays gone — the notes were only
//     checked while dual was OFF above; these render in the dual-ON state.
await page.locator('button[aria-label="Dual subtitles on/off"]').click();
await page.waitForTimeout(400);
out.checks.dualPreviewStays = (await page.locator('.dual-preview-box').count()) === 1;
out.checks.dualOnNotesGone = (await page.getByText('Dual mode is on —').count()) === 0
  && (await page.getByText('Where to find it: Nuvio renders').count()) === 0
  && (await page.getByText('No API keys set — the built-in keyless layers').count()) === 0;
await page.locator('button[aria-label="Dual subtitles on/off"]').click(); // back off
await page.waitForTimeout(300);

// 5b. the primary provider's key box (gemini default). Task 445: the
//     per-provider "Test provider" buttons are REMOVED — ONE unified
//     "Test API key" button (below) owns testing for the whole chain.
out.checks.geminiKeyBox = (await page.locator('input[aria-label="Google Gemini API key"]').count()) === 1;
out.checks.perProviderTestButtonsGone = (await page.locator('button', { hasText: 'Test provider' }).count()) === 0;
out.checks.unifiedTestBtn = (await aiSec.locator('button', { hasText: 'Test API key' }).count()) === 1;
// Task 445: the unified button sits AFTER every key box and BEFORE the
// Target languages block — the owner's exact placement order.
out.checks.testBtnAboveTargets = await page.evaluate(() => {
  const sec = [...document.querySelectorAll('.section')].find((s) => (s.querySelector('.section-title')?.textContent || '').includes('AI Translation'));
  if (!sec) return false;
  const kids = [...sec.querySelectorAll('button, .option-block')].filter((el) => el.matches('button') || el.querySelector('.option-label'));
  const btn = kids.find((el) => el.matches('button') && el.textContent.includes('Test API key'));
  const tgt = kids.find((el) => !el.matches('button') && (el.querySelector('.option-label')?.textContent || '').includes('Target languages'));
  if (!btn || !tgt) return false;
  return kids.indexOf(btn) < kids.indexOf(tgt);
});
// Task 445: every KEYED provider box carries an official Get key link
// (googletranslate + custom are keyless — no link, honest Keyless chip).
const getKeyHrefs = await page.evaluate(() => {
  const sec = [...document.querySelectorAll('.section')].find((s) => (s.querySelector('.section-title')?.textContent || '').includes('AI Translation'));
  return sec ? [...sec.querySelectorAll('a.subkey-link')].map((a) => a.href) : [];
});
out.checks.getKeyLinkCount = getKeyHrefs.length === 1; // gemini (the only selected provider) — the rest land with the multi-tick below
out.checks.getKeyOfficialUrl = getKeyHrefs[0] === 'https://aistudio.google.com/apikey';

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
// Task 474 re-aim: the "(primary)" suffix is GONE (owner order — every
//    picked provider is primary by design, the tag carried no information);
//    the labels are plain "X API key" and the multi tick still renders 3 boxes.
out.checks.failoverLabels = (await aiSec.locator('span', { hasText: '(primary)' }).count()) === 0
  && (await aiSec.locator('span', { hasText: /^(Google Gemini|DeepSeek|Mistral) API key$/ }).count()) === 3;
out.checks.perBoxTestButtonsGone = (await aiSec.locator('button', { hasText: 'Test provider' }).count()) === 0;
out.checks.unifiedTestBtnStillOne = (await aiSec.locator('button', { hasText: 'Test API key' }).count()) === 1;
// Task 445: the multi state adds the OTHER keyed providers' official links —
// DeepSeek + Mistral boxes carry theirs (gemini already carried its own).
const getKeyHrefsMulti = await page.evaluate(() => {
  const sec = [...document.querySelectorAll('.section')].find((s) => (s.querySelector('.section-title')?.textContent || '').includes('AI Translation'));
  return sec ? [...sec.querySelectorAll('a.subkey-link')].map((a) => a.href) : [];
});
out.checks.getKeyLinksFollowChain = getKeyHrefsMulti.length === 3
  && getKeyHrefsMulti.includes('https://platform.deepseek.com/api_keys')
  && getKeyHrefsMulti.includes('https://console.mistral.ai/api-keys');
out.checks.metaProviderCount = (await page.locator('.section-meta', { hasText: '3 providers' }).count()) === 1;
await page.locator('input[aria-label="Multiple AI providers"]').uncheck({ force: true });
await page.waitForTimeout(300);
out.checks.untickClearsExtras = (await aiSec.locator('.sub-type-card.is-active').count()) === 1
  && (await aiSec.locator('button', { hasText: 'Test provider' }).count()) === 0
  && (await aiSec.locator('button', { hasText: 'Test API key' }).count()) === 1;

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

// 8b-430. the site footer (owner: "only keep privacy and policy and
//     disclaimer for all configuration ui pages and sections"): exactly the
//     two legal links, the no-hosting description GONE.
out.checks.footerLegalOnly = await page.evaluate(() => {
  const f = document.querySelector('footer.app-footer');
  if (!f) return 'missing';
  const text = (f.innerText || '').trim();
  if (/retrieves metadata|hosts no media/i.test(text)) return 'desc-present';
  const links = [...f.querySelectorAll('button.app-footer-link')].map((b) => b.textContent.trim());
  return JSON.stringify(links) === JSON.stringify(['Privacy Policy', 'Disclaimer']) ? 'ok' : `links:${links.join('|')}`;
});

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
  && c.learnGatedOff && c.explainParagraphsGone.length === 0
  && c.dualChipGone && c.dualPreviewStays && c.dualOnNotesGone
  && c.providerPills >= 11 && c.multiTick && c.modelOverrideGone && c.fallbackGone
  && c.workflowSegGone && c.sourceDropdownGone && c.targetDropdownGone && c.bypassGone
  && c.learnToggleAppearsAfterAiOn && c.learnBetweenSecondaryAndDual
  && c.learnChooserAppears && c.learnPanelOpens && c.learnRowTicks
  && c.learnInsetVsDual === 0 && c.learnLevelVsSecondary === 0 && c.learnRowAndBlockPattern
  && c.aiMetaFallbackEn && c.secondaryPanel && c.aiMetaFollowsSecondary
  && c.targetDropdownPresent && c.targetPanelOpens && c.targetMetaFollowsPicks && c.targetCap6 && c.targetClearRestoresDerivation
  && c.footerLegalOnly === 'ok'
  && c.geminiKeyBox && c.perProviderTestButtonsGone && c.unifiedTestBtn && c.testBtnAboveTargets
  && c.getKeyLinkCount && c.getKeyOfficialUrl && c.customFieldsAppear
  && c.multiPillsActive && c.keyBoxesBelowFirst && c.failoverLabels
  && c.perBoxTestButtonsGone && c.unifiedTestBtnStillOne && c.getKeyLinksFollowChain
  && c.metaProviderCount && c.untickClearsExtras
  && c.primaryPanel && c.extendedLangAcehnese && c.extendedLangZhCn
  && c.horizOverflow === 0 && c.noSectionClips.length === 0
  && c.mobileHorizOverflow === 0 && c.mobileNoSectionClips === 0;
console.log(`UI-AUDIT: ${pass ? 'PASS' : 'FAIL'}`);
process.exit(pass ? 0 : 1);
