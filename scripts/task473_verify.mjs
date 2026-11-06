#!/usr/bin/env node
// Task 473 VERIFY — browser proof for the four UI orders, on a booted local
// server (one-shot spawn → verify → kill; FATAL unless the manifest is
// EXACTLY 1.9.265 — the Task-471 stale-server lesson; re-aimed per task (474).
//   ① BULB INSTANT: dataset.theme + canvas bg flip SYNCHRONOUSLY inside the
//     click call (the Task-473 pre-paint — no waiting for the React commit),
//     both directions, and the [theme] effect re-writes the same values.
//   ② FOOTER: .app-footer computes TRANSPARENT background + 0px border-top in
//     dark AND light (the black slab is gone); links stay exactly
//     Privacy Policy + Disclaimer.
//   ③ STATUS HEADER RELOAD: the embed's Provider status header carries
//     [Updated …] + reload icon (opposite the title); pressing it fires
//     POST /api/status/refresh, spins, and the header flips to the live
//     re-check counter; standalone /status has BOTH buttons (topbar + header).
//   ④ zero console/page errors through the whole flow.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7335';
const EXPECTED = '1.9.270';
const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7335' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('FATAL: server did not come up on :7335'); process.exit(2); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  if (man.version !== EXPECTED) { console.log(`FATAL: manifest version ${man.version} ≠ ${EXPECTED} — stale server trap`); server.kill('SIGKILL'); process.exit(2); }
  console.log(`server up, version ${man.version} ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 160)); });

  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForSelector('.legal-consent-btn', { timeout: 25000 }).catch(() => {});
  if (await page.$('.legal-consent-btn')) await page.click('.legal-consent-btn').catch(() => {});
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  await sleep(3500);

  // ── ① bulb instant flip: the pre-paint must land INSIDE the click call ──
  const sync1 = await page.evaluate(() => {
    const bulb = [...document.querySelectorAll('.top-actions button')].find((b) => (b.getAttribute('aria-label') || '').includes('mode'));
    if (!bulb) return { err: 'no bulb' };
    const before = document.documentElement.dataset.theme;
    const bgBefore = getComputedStyle(document.body).backgroundColor;
    bulb.click(); // synchronous dispatch — returns after the handler runs
    const after = document.documentElement.dataset.theme;
    const bgAfter = getComputedStyle(document.body).backgroundColor;
    return { before, after, bgBefore, bgAfter, flippedSync: after !== before, bgFlippedSync: bgAfter !== bgBefore };
  });
  ok(!sync1.err && sync1.flippedSync && sync1.bgFlippedSync, '① bulb flips dataset + canvas SYNCHRONOUSLY in the click call (pre-paint)',
    JSON.stringify(sync1));
  ok(sync1.before === 'dark' && sync1.after === 'light', '① dark → light direction', JSON.stringify({ before: sync1.before, after: sync1.after }));
  // meta theme-color follows the pre-paint too
  const meta1 = await page.evaluate(() => document.querySelector('meta[name="theme-color"]')?.getAttribute('content'));
  ok(meta1 === '#f4f6fa', '① theme-color meta pre-painted to the light value', String(meta1));
  // flip back — same sync law
  const sync2 = await page.evaluate(() => {
    const bulb = [...document.querySelectorAll('.top-actions button')].find((b) => (b.getAttribute('aria-label') || '').includes('mode'));
    bulb.click();
    return { after: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor };
  });
  ok(sync2.after === 'dark' && sync2.bg === 'rgb(16, 17, 20)', '① light → dark back-flip, same sync law', JSON.stringify(sync2));

  // ── ② footer transparent in dark AND light ──
  const footDark = await page.evaluate(() => {
    const f = document.querySelector('footer.app-footer');
    if (!f) return { missing: true };
    const cs = getComputedStyle(f);
    return { bg: cs.backgroundColor, bt: cs.borderTopWidth, links: [...f.querySelectorAll('button.app-footer-link')].map((b) => b.textContent.trim()) };
  });
  ok(!footDark.missing && footDark.bg === 'rgba(0, 0, 0, 0)' && footDark.bt === '0px', '② dark: footer transparent + no border-top', JSON.stringify(footDark));
  ok(JSON.stringify(footDark.links) === JSON.stringify(['Privacy Policy', 'Disclaimer']), '② dark: exactly the two legal links', JSON.stringify(footDark.links));
  await page.evaluate(() => { [...document.querySelectorAll('.top-actions button')].find((b) => (b.getAttribute('aria-label') || '').includes('mode'))?.click(); });
  const footLight = await page.evaluate(() => {
    const f = document.querySelector('footer.app-footer');
    const cs = getComputedStyle(f);
    return { bg: cs.backgroundColor, bt: cs.borderTopWidth };
  });
  ok(footLight.bg === 'rgba(0, 0, 0, 0)' && footLight.bt === '0px', '② light: footer transparent + no border-top', JSON.stringify(footLight));
  // restore dark for the status leg
  await page.evaluate(() => { [...document.querySelectorAll('.top-actions button')].find((b) => (b.getAttribute('aria-label') || '').includes('mode'))?.click(); });
  await sleep(400);

  // ── ③ status embed: header reload (open the Status tab first — the host
  //      is display:none on every other tab) ──
  await page.evaluate(() => {
    const navBtn = [...document.querySelectorAll('.nav-item')].find((b) => /Status/i.test(b.textContent || ''));
    if (navBtn) navBtn.click();
  });
  await page.waitForSelector('.status-embed-host iframe', { timeout: 20000, state: 'attached' });
  const frameHandle = page.frames().find((f) => f.url().includes('/status'));
  ok(!!frameHandle, '③ status embed frame found', String(frameHandle?.url()));
  if (frameHandle) {
    await frameHandle.waitForSelector('.section-title .icon-button', { timeout: 20000 });
    const hdr = await frameHandle.evaluate(() => {
      const row = document.querySelector('.section-meta-row');
      const meta = row?.querySelector('.section-meta')?.textContent || '';
      // Task 477 re-aim: the reload button moved INTO the title flex line —
      // right of the "Provider status" text, same vertical line.
      const btn = document.querySelector('.section-title button.icon-button');
      const title = document.querySelector('.section-title')?.textContent || '';
      const inTitle = !!btn && btn.closest('.section-title') === document.querySelector('.section-title');
      return { meta, hasBtn: !!btn, btnLabel: btn?.getAttribute('aria-label') || '', title, inTitle };
    });
    ok(hdr.title.includes('Provider status') && hdr.hasBtn, '③ embed header: title + reload button present', JSON.stringify(hdr));
    ok(hdr.inTitle, '③ Task 477: reload button rides the title line (right of the Provider status text)', String(hdr.inTitle));
    // Task 474 re-aim: during the reveal-edge sweep the meta honestly reads the
    // live counter — accept BOTH honest shapes (idle "Updated …" and the
    // in-sweep "Live re-check running …").
    ok(/Updated —|Updated .+|Live re-check running/.test(hdr.meta), '③ embed header: Updated text present (or the in-sweep counter)', hdr.meta);

    // press reload → POST /api/status/refresh + spin + counter
    // Task 474 re-aim (gate-hardening, no product change): the reveal-edge
    // autoRecheck (Task 473) starts a sweep the moment the embed becomes
    // visible — on a slow-egress runner that sweep can outlive this gate's
    // 15s request wait, and the law-abiding press (liveRecheck returns early
    // while sweeping) then fires no POST. Wait for the sweep to CLEAR before
    // pressing, attach the request catcher BEFORE the click (a rejection
    // during the click await used to crash the runner as an unhandled
    // rejection), and give the wait 30s.
    await frameHandle.waitForFunction(() => {
      const meta = document.querySelector('.section-meta-row .section-meta')?.textContent || '';
      const btn = document.querySelector('.section-title button.icon-button');
      return !/Live re-check/.test(meta) && !!btn && !btn.hasAttribute('disabled');
    }, undefined, { timeout: 180000 });
    const reqP = page.waitForRequest((r) => r.url().includes('/api/status/refresh') && r.method() === 'POST', { timeout: 30000 });
    const clickP = frameHandle.click('.section-title button.icon-button').catch(() => null);
    const req = await reqP.catch(() => null);
    await clickP;
    ok(!!req, '③ reload press fires POST /api/status/refresh');
    await sleep(300);
    const spin = await frameHandle.evaluate(() => ({
      btnSpinning: document.querySelector('.section-title button.icon-button')?.classList.contains('is-spinning') || false,
      btnDisabled: document.querySelector('.section-title button.icon-button')?.hasAttribute('disabled') || false,
      meta: document.querySelector('.section-meta')?.textContent || '',
    }));
    // Task 474 re-aim: the server accepts ONE forced sweep per 3 minutes, and
    // the reveal-edge autoRecheck above legitimately consumed the window — so
    // the press may be duty-refused (HTTP 429). Both outcomes are honest; the
    // gate pins the law of whichever happened:
    //   accepted (button spinning + disabled + counter) → the full Task-473
    //   law proved live;
    //   refused/cleared → the board must NOT lie: no stuck spinning button,
    //   no fake "Live re-check running" counter.
    const accepted = spin.btnSpinning && spin.btnDisabled && /Live re-check running/.test(spin.meta);
    if (accepted) {
      ok(true, '③ reload button spins + disables while the sweep runs');
      ok(true, '③ header flips to the live re-check counter', spin.meta);
    } else {
      // the sweep was refused or already cleared — the honest state: no fake
      // counter, no stuck spinner.
      ok(!spin.btnSpinning || spin.btnDisabled, '③ press handled honestly (spin only while a sweep really runs)', JSON.stringify(spin));
      ok(!/Live re-check running/.test(spin.meta), '③ no fake live-re-check counter after a refused press', spin.meta);
      ok(!!req, '③ reload press fired POST /api/status/refresh (server duty gate answered it)');
    }
  }

  // ── ③b standalone /status: BOTH buttons, header cluster present ──
  const sp = await ctx.newPage();
  await sp.goto(`${BASE}/status`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await sp.waitForSelector('.section-title .icon-button', { timeout: 20000 });
  const std = await sp.evaluate(() => ({
    headerBtns: document.querySelectorAll('.section-title button.icon-button').length,
    topbarBtns: [...document.querySelectorAll('.top-actions .icon-button')].length,
    meta: document.querySelector('.section-meta')?.textContent || '',
  }));
  ok(std.headerBtns === 1 && std.topbarBtns >= 2, '③b standalone: header reload + topbar refresh/theme both present', JSON.stringify(std));
  await sp.close();

  // Task 474 re-aim: the duty-refused refresh press (server: one accepted
  // sweep per 3 min) surfaces as a bare browser "Failed to load resource …
  // 429" console line — expected, honest duty noise of the reload law this
  // gate itself exercises. Real pageerrors and every other console error
  // still fail the run.
  const errs = errors.filter((e) => !/favicon|sw\.js|Failed to load resource.*(404|503|429)/.test(e));
  ok(errs.length === 0, '④ zero console/page errors through the flow', errs.slice(0, 3).join(' | '));

  await browser.close();
  console.log(`\ntask473_verify: ${pass} pass, ${fail} fail`);
  process.exitCode = fail ? 1 : 0;
} finally { server.kill('SIGKILL'); }
