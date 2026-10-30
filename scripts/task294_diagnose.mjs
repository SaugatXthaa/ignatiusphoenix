// Task 294 — diagnose the 4 user-reported Themes bugs empirically:
//   ① slider shows a BOX while sliding (should not; soft press-glow instead)
//   ② custom gradient angle "not working like the real website"
//   ③ aurora glow "not working like the real website"
//   ④ corner roundness does not reach inner option/tool boxes
// Run: node scripts/task294_diagnose.mjs [base]
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://127.0.0.1:7199';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 1600 }, hasTouch: true });
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 200)));
await page.goto(`${base}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForTimeout(2500);

// open Themes tab (viewport ≤980px = collapsed sidebar → open it first)
const burger = page.locator('.topbar-hamburger').first();
if (await burger.count()) { await burger.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(500); }
const themesBtn = page.locator('.nav-item', { hasText: 'Themes' }).first();
if (await themesBtn.count()) { await themesBtn.click({ timeout: 4000 }).catch(() => {}); await page.waitForTimeout(900); }
else { await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Themes'); if (b) b.click(); }); await page.waitForTimeout(900); }
console.log('themes visible:', await page.evaluate(() => document.body.innerText.includes('Custom gradient') || document.body.innerText.includes('Aurora glow')));

const info = await page.evaluate(() => {
  const out = {};
  out.lookOn = document.documentElement.dataset.look || null;
  out.aurEl = !!document.querySelector('.look-aur');
  const aur = document.querySelector('.look-aur');
  if (aur) {
    const cs = getComputedStyle(aur);
    out.aurOpacity = cs.opacity; out.aurZ = cs.zIndex; out.aurPos = cs.position;
    out.aurRect = JSON.parse(JSON.stringify(aur.getBoundingClientRect()));
    // what ancestor creates a stacking context that would trap z-index:-1?
    let anc = aur.parentElement, traps = [];
    while (anc && anc !== document.documentElement) {
      const s = getComputedStyle(anc);
      if (s.transform !== 'none' || s.filter !== 'none' || s.opacity !== '1' ||
          (s.position !== 'static' && s.zIndex !== 'auto') || s.isolation === 'isolate' ||
          s.backdropFilter !== 'none' || s.contain.includes('paint')) {
        traps.push({ cls: anc.className && String(anc.className).slice(0, 40), tag: anc.tagName, transform: s.transform, filter: s.filter, opacity: s.opacity, position: s.position, z: s.zIndex, isolation: s.isolation, backdrop: s.backdropFilter });
      }
      anc = anc.parentElement;
    }
    out.aurStackingTraps = traps;
    out.aurVarLkAur = getComputedStyle(document.documentElement).getPropertyValue('--lk-aur');
  }
  const body = getComputedStyle(document.body);
  out.bodyBgImage = body.backgroundImage.slice(0, 120);
  out.bodyBgColor = body.backgroundColor;
  out.bodyOverflowX = body.overflowX;
  // html background — if set, body bg no longer propagates to canvas
  out.htmlBg = getComputedStyle(document.documentElement).backgroundImage.slice(0, 60) || '(none)';
  out.htmlBgColor = getComputedStyle(document.documentElement).backgroundColor;
  return out;
});
console.log('== AURORA/BG STATE (defaults) ==\n', JSON.stringify(info, null, 1));

// ② drive the angle slider live: click Custom gradient, set colors apart, sweep angle
const angle = await page.evaluate(async () => {
  const out = {};
  const findBtn = (txt) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === txt);
  const cg = findBtn('Custom gradient');
  if (!cg) return { err: 'NO-CUSTOM-GRADIENT-BUTTON' };
  cg.click(); await new Promise((r) => setTimeout(r, 300));
  // set start/end colors via the color inputs
  const colors = [...document.querySelectorAll('input[type="color"]')];
  out.colorInputs = colors.length;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  if (colors[0]) { setter.set.call(colors[0], '#ff0000'); colors[0].dispatchEvent(new Event('input', { bubbles: true })); }
  if (colors[1]) { setter.set.call(colors[1], '#0000ff'); colors[1].dispatchEvent(new Event('input', { bubbles: true })); }
  await new Promise((r) => setTimeout(r, 300));
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  out.rangeCount = ranges.length;
  const labels = ranges.map((r) => r.getAttribute('aria-label'));
  out.labels = labels;
  const ang = ranges.find((r) => r.getAttribute('aria-label') === 'Angle');
  if (!ang) return { ...out, err: 'NO-ANGLE-RANGE' };
  const bgAt = () => getComputedStyle(document.body).backgroundImage.slice(0, 160);
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  setVal(ang, 160); await new Promise((r) => setTimeout(r, 250));
  out.bgAt160 = bgAt();
  setVal(ang, 300); await new Promise((r) => setTimeout(r, 250));
  out.bgAt300 = bgAt();
  out.angleChangedLive = out.bgAt160 !== out.bgAt300;
  // ALSO: does the background survive a re-render (React commit)?
  await new Promise((r) => setTimeout(r, 600));
  out.bgAt300AfterSettle = bgAt();
  // the Custom gradient card swatch should follow too
  const cg2 = findBtn('Custom gradient');
  out.cardSwatch = cg2 ? getComputedStyle(cg2).backgroundImage.slice(0, 140) : null;
  return out;
});
console.log('== ANGLE TEST ==\n', JSON.stringify(angle, null, 1));

// ③ aurora: sweep the Aurora glow slider, watch .look-aur opacity + paint
const aur = await page.evaluate(async () => {
  const out = {};
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  const a = ranges.find((r) => r.getAttribute('aria-label') === 'Aurora glow');
  if (!a) return { err: 'NO-AURORA-RANGE' };
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const state = () => {
    const el = document.querySelector('.look-aur');
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // elementFromPoint at a blob position — does anything else paint there?
    const probe = document.elementFromPoint(Math.round(window.innerWidth * 0.9), Math.round(window.innerHeight * 0.85));
    return { opacity: cs.opacity, vis: cs.visibility, display: cs.display, w: Math.round(r.width), h: Math.round(r.height), topEl: probe ? probe.className && String(probe.className).slice(0, 50) || probe.tagName : null };
  };
  setVal(a, 100); await new Promise((r) => setTimeout(r, 400));
  out.at100 = state();
  out.blobVisible = (() => { const i = document.querySelector('.look-aur i'); if (!i) return false; const cs = getComputedStyle(i); return cs.width && cs.animationName; })();
  out.blobAnim = document.querySelector('.look-aur i') ? getComputedStyle(document.querySelector('.look-aur i')).animationName : null;
  setVal(a, 0); await new Promise((r) => setTimeout(r, 800));
  out.at0 = state();
  setVal(a, 47); await new Promise((r) => setTimeout(r, 400));
  out.at47 = state();
  return out;
});
console.log('== AURORA TEST ==\n', JSON.stringify(aur, null, 1));

// ④ radius: set Corner roundness 38 → measure inner boxes, then 6
const rad = await page.evaluate(async () => {
  const out = {};
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  const ranges = [...document.querySelectorAll('.lk-rg input[type="range"]')];
  const r = ranges.find((x) => x.getAttribute('aria-label') === 'Corner roundness');
  if (!r) return { err: 'NO-RADIUS-RANGE' };
  const setVal = (el, v) => { setter.set.call(el, String(v)); el.dispatchEvent(new Event('input', { bubbles: true })); };
  const SELS = ['.section', '.option-block', '.option-row', '.look-seg', '.look-seg button', '.segmented', '.segmented-btn', '.lk-chip', '.tool-button', '.preset-chip', '.toggle-switch', '.button', '.button.ghost', '.thm-card', '.bgo', '.sw3', '.pv2', '.lk-card', '.provider-card', '.stream-card', '.sub-dd-box', '.quality-drawer', '.status-embed-box', '.fnt-card', '.nav-item', '.tab-btn', '.tab-head', '.form-input', '.inf-badge', '.formatter-card'];
  const measure = () => {
    const m = {};
    for (const s of SELS) {
      const el = document.querySelector(s);
      if (el) m[s] = getComputedStyle(el).borderRadius;
    }
    m['--lk-radius'] = getComputedStyle(document.documentElement).getPropertyValue('--lk-radius');
    return m;
  };
  setVal(r, 38); await new Promise((r2) => setTimeout(r2, 350));
  out.at38 = measure();
  setVal(r, 6); await new Promise((r2) => setTimeout(r2, 350));
  out.at6 = measure();
  // which selectors did NOT change between 38 and 6?
  out.unchanged = Object.keys(out.at38).filter((k) => k !== '--lk-radius' && out.at38[k] === out.at6[k]);
  setVal(r, 22); await new Promise((r2) => setTimeout(r2, 300));
  return out;
});
console.log('== RADIUS TEST ==\n', JSON.stringify(rad, null, 1));

// ① slider drag box: what styling applies on :active/:focus-visible right now
const slider = await page.evaluate(() => {
  const el = document.querySelector('.lk-rg input[type="range"]');
  if (!el) return { err: 'no range' };
  const cs = getComputedStyle(el);
  return { outline: cs.outline, boxShadow: cs.boxShadow.slice(0, 120), borderRadius: cs.borderRadius, accentColor: cs.accentColor, height: cs.height };
});
console.log('== SLIDER RESTING STATE ==\n', JSON.stringify(slider, null, 1));

await page.screenshot({ path: '/home/z/my-project/task294/diag_themes.png', fullPage: false });
await browser.close();
console.log('DONE — screenshot /home/z/my-project/task294/diag_themes.png');
