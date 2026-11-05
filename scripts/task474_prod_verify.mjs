#!/usr/bin/env node
// Task 474 PRODUCTION verification — live Render, real browser, REAL keys,
// NO mocks: the exact user flow (open /configure → login UUID+password → the
// chips must show real-time Valid/Invalid WITHOUT any manual Test press).
//   0 deploy wait: poll the manifest until it is EXACTLY 1.9.265.
//   ① served bytes: no primary-suffix tag anywhere, login-suite + retry + is-muted shipped.
//   ② the login fires the real verification pass: wyzie/gemini/openrouter chips
//     land REAL verdicts from the REAL upstreams (Render egress), no manual press.
//   ③ tags: zero primary-suffix spans, plain "X API key" labels, Keyless chip intact.
//   ④ badge vertical line: every badge top-aligns with its provider name (≤3px).
//   ⑤ manual Test API key still works live.
//   ⑥ zero pageerrors. Probe account deleted afterwards.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
const EXPECTED = '1.9.266';
const PW = 'task474-prod-' + Math.random().toString(36).slice(2, 10);
const WYZIE = 'wyzie-tp27lyf2kbnr2u16bpyl1pmpdo3zf4jf';
const GEM = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OR = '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';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  // ⓪ deploy wait (bounded 9 min)
  let ver = '';
  for (let i = 0; i < 90; i++) {
    try { ver = (await (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(8000) })).json()).version; } catch {}
    if (ver === EXPECTED) break;
    process.stdout.write(`\rwaiting for deploy… ${ver || 'down'}          `);
    await sleep(6000);
  }
  console.log(`\ndeploy: manifest ${ver} ${ver === EXPECTED ? '✓' : '✗ (stale — aborting, NOT a code failure)'}`);
  if (ver !== EXPECTED) process.exit(2);

  // ① served bytes
  const js = await (await fetch(`${BASE}/public/configure.js?v=${Date.now()}`, { signal: AbortSignal.timeout(30000) })).text();
  const css = await (await fetch(`${BASE}/public/configure.css?v=${Date.now()}`, { signal: AbortSignal.timeout(30000) })).text();
  ok(!js.includes('(primary)'), '① served configure.js carries NO primary-suffix tag');
  ok(js.includes('scheduleLoginKeyTests') && js.includes('verdictClass: "retry"'), '① login auto-test + honest retry shipped');
  ok(css.includes('.subkey-chip.is-muted'), '① muted Retry chip CSS shipped');

  // probe account (owner's shape: wyzie + gemini leader + openrouter extra)
  const saved = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    password: PW,
    config: { wyzie_api_key: WYZIE, sub_langs_primary: 'en', sub_langs_secondary: 'ne', sub_dual: 'on',
      tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM, tr_openrouter_api_key: OR,
      tr_multi: 'on', tr_providers: 'openrouter', tr_target_langs: 'ne' } }),
    signal: AbortSignal.timeout(30000) }).then((r) => r.json());
  uuid = saved.userUUID || saved.uuid;
  if (!uuid) { console.log('FATAL: probe account create failed: ' + JSON.stringify(saved).slice(0, 160)); process.exit(2); }
  console.log(`probe account ${uuid.slice(0, 8)}… ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.locator('.legal-consent-btn').click({ timeout: 20000 });
  await page.waitForSelector('.top-actions button', { timeout: 45000 });
  await sleep(1200);
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  // the login verification pass runs against REAL upstreams (gemini ~1-3s, openrouter ~2-4s, wyzie ~1-3s)
  await sleep(12000);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').includes('Subtitles')); if (b) b.click(); });
  await sleep(1500);

  const chipOf = (label) => {
    const card = [...document.querySelectorAll('.section div')].filter((d) => d.querySelector?.('span')?.textContent === label).pop();
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? { text: chip.textContent, cls: chip.className } : null;
  };
  const wy = await page.evaluate(`(${chipOf.toString()})('Wyzie Subs')`).catch(() => null);
  const gem = await page.evaluate(`(${chipOf.toString()})('Google Gemini API key')`).catch(() => null);
  const or = await page.evaluate(`(${chipOf.toString()})('OpenRouter API key')`).catch(() => null);
  // 2026-11-06 measured truth: wyzie's free daily cap (1,000/day) is EXHAUSTED — the honest chip is amber Quota (the key is fine), never a red Error blaming the key.
  ok(!!wy && (wy.text === 'Valid' || wy.text === 'Quota') && !/is-bad/.test(wy.cls), '② wyzie chip = Valid-or-amber-Quota from the LOGIN pass (never a red lie)', JSON.stringify(wy));
  ok(!!gem && gem.text === 'Valid', '② gemini chip = Valid from the LOGIN pass (real Google via Render egress)', JSON.stringify(gem));
  ok(!!or && or.text === 'Valid', '② openrouter chip = Valid from the LOGIN pass (real OpenRouter)', JSON.stringify(or));

  // ③ tags
  const primaryCount = await page.locator('span', { hasText: '(primary)' }).count();
  ok(primaryCount === 0, '③ zero primary-suffix spans on production (multi mode)', `count=${primaryCount}`);
  const labels = await page.evaluate(() => [...document.querySelectorAll('.section span')].filter((s) => /^(Google Gemini|OpenRouter) API key$/.test(s.textContent || '')).map((s) => s.textContent));
  ok(labels.includes('Google Gemini API key') && labels.includes('OpenRouter API key'), '③ plain "X API key" labels on production', JSON.stringify(labels));

  // ④ vertical badge line
  const align = await page.evaluate(() => {
    const names = ['Google Gemini API key', 'OpenRouter API key', 'SubSource', 'SubDL', 'Wyzie Subs', 'Jimaku', 'Subs.ro'];
    const out = [];
    for (const n of names) {
      const span = [...document.querySelectorAll('.section span')].find((s) => (s.textContent || '') === n);
      if (!span) { out.push({ n, missing: true }); continue; }
      const row = span.parentElement;
      const cluster = [...row.children].find((c) => c !== span && (c.querySelector?.('.subkey-chip') || c.querySelector?.('.subkey-link')));
      const chip = cluster?.querySelector?.('.subkey-chip');
      const target = chip || cluster;
      if (!target) { out.push({ n, noTarget: true }); continue; }
      out.push({ n, delta: Math.round(target.getBoundingClientRect().top - span.getBoundingClientRect().top) });
    }
    return out;
  });
  const bad = align.filter((a) => a.missing || a.noTarget || Math.abs(a.delta) > 3);
  ok(bad.length === 0, '④ every badge top-aligns with its provider name on the real phone layout', JSON.stringify(align));

  // ⑤ manual Test API key live re-verdict
  const btn = page.locator('.section button', { hasText: 'Test API key' }).last();
  await btn.scrollIntoViewIfNeeded().catch(() => {});
  await page.evaluate(() => { const bs = [...document.querySelectorAll('.section button')].filter((b) => b.textContent.trim() === 'Test API key'); bs[bs.length - 1]?.click(); });
  // REAL upstreams through Render egress: the parallel gemini+openrouter tests
  // legitimately take 10-30s — poll the chip until it leaves Testing… (cap 40s).
  let gem2 = null;
  for (let i = 0; i < 20; i++) {
    await sleep(2000);
    gem2 = await page.evaluate(`(${chipOf.toString()})('Google Gemini API key')`).catch(() => null);
    if (gem2 && gem2.text !== 'Testing…') break;
  }
  // Task-450 honesty law: a real upstream verdict is Valid (green) or an
  // amber cause-class (Quota/Busy/Restricted — the key is NOT the problem;
  // Google answered literal "high demand" 5xx bursts during measured runs).
  // What ⑤ proves: the press produced a FRESH REAL verdict — never a stuck
  // chip, never a transport "Error" lie.
  ok(!!gem2 && ['Valid', 'Quota', 'Busy', 'Restricted'].includes(gem2.text) && !/is-bad/.test(gem2.cls),
    '⑤ manual Test API key re-verdicts live on production (fresh real verdict, never a red lie)', JSON.stringify(gem2));

  ok(pageErrors.length === 0, '⑥ zero pageerrors through the whole production flow', JSON.stringify(pageErrors.slice(0, 3)));
  await browser.close();
  console.log(`\nTASK474 PROD VERIFY: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  fail++;
} finally {
  try { if (uuid) await fetch(`${BASE}/api/config/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW }), signal: AbortSignal.timeout(30000) }); } catch {}
}
process.exit(fail ? 1 : 0);
