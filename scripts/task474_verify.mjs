#!/usr/bin/env node
// Task 474 VERIFY — browser proof for the four v4 orders, on a booted local
// server (one-shot spawn → verify → kill; FATAL unless the manifest is
// EXACTLY 1.9.265 — the stale-server lesson). All test endpoints are MOCKED
// at the route layer so the CLIENT mechanics are proven deterministically
// (the real lanes were proven live in production by task474_repro_loginburst).
//   ① LOGIN AUTO-TEST (owner: "when user login ... automatically test api keys
//     for all subtitles providers, and ai translation providers ... every time
//     user login"): the login fires ONE batched /test-keys for all five
//     subtitle keys (NOT five per-key requests — the hydration effects stood
//     down) + ONE /test-translation per selected keyed AI provider — and a
//     deliberately-failing batch self-heals through the retries to Valid.
//   ② TRANSPORT ≠ VERDICT: an openrouter mock that always fails lands as the
//     muted "Retry" chip (class is-muted), NEVER a red Error/Invalid.
//   ③ TAGS: zero "(primary)" spans in multi mode; labels are plain "X API
//     key"; an empty keyed box (Custom) carries NO "Optional" chip; keyless
//     boxes still read "Keyless".
//   ④ VERTICAL BADGE LINE: every badge sits on its provider name's FIRST line
//     (top delta ≤ 3px), including the long SubtitleCat label.
//   ⑤ manual Test API key still works on top of the auto layer.
//   ⑥ zero pageerrors / zero unexpected console errors (deliberate mock
//     failures excluded).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/home/z/.npm-global/lib/node_modules/playwright')); }

const ROOT = '/home/z/my-project/phoenix-analysis';
const BASE = 'http://127.0.0.1:7336';
const EXPECTED = '1.9.266';
const PW = 'task474-verify-' + Math.random().toString(36).slice(2, 10);
const WYZIE = 'wyzie-tp27lyf2kbnr2u16bpyl1pmpdo3zf4jf';
const GEM = 'AQ.Ab8RN6LTE75N1vLEWn1dw7m91zM6tBm-xwzZuebU0tCouGatrg';
const OR = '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';

const server = spawn('node', ['src/index.js'], { cwd: ROOT, env: { ...process.env, PORT: '7336', DATABASE_URL: `file:///tmp/task474_verify-${process.pid}.db`, SECRET_KEY: 'task474-local-verify-secret' }, stdio: ['ignore', 'ignore', 'ignore'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); } };

let uuid = null;
try {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { await sleep(500); try { up = (await fetch(`${BASE}/manifest.json`, { signal: AbortSignal.timeout(1500) })).ok; } catch {} }
  if (!up) { console.log('FATAL: server did not come up on :7336'); process.exit(2); }
  const man = await (await fetch(`${BASE}/manifest.json`)).json();
  if (man.version !== EXPECTED) { console.log(`FATAL: manifest version ${man.version} ≠ ${EXPECTED} — stale server trap`); server.kill('SIGKILL'); process.exit(2); }
  console.log(`server up, version ${man.version} ✓`);

  // probe account in the owner's shape: 1 subtitle key + gemini leader + openrouter extra
  const cfg = {
    wyzie_api_key: WYZIE,
    sub_langs_primary: 'en', sub_langs_secondary: 'ne', sub_dual: 'on',
    tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: GEM,
    tr_openrouter_api_key: OR, tr_multi: 'on', tr_providers: 'openrouter',
    tr_target_langs: 'ne',
  };
  const saved = await fetch(`${BASE}/api/config/save`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW, config: cfg }) }).then((r) => r.json());
  uuid = saved.userUUID || saved.uuid;
  if (!uuid) { console.log('FATAL: probe account create failed: ' + JSON.stringify(saved).slice(0, 160)); server.kill('SIGKILL'); process.exit(2); }
  console.log(`probe account ${uuid.slice(0, 8)}… ✓`);

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });

  // ── the mock lanes + request counters ──
  // Failures ride HTTP 500 — deliberately NOT in fetchResilient's internal
  // retry set {502,503,504} — so every route hit is exactly one LOGICAL
  // attempt of the client's own Task-474 retry chain (bounded 3).
  const count = { keysBatch: 0, trGemini: 0, trOpenrouter: 0, models: 0, keyless: 0 };
  await page.route('**/api/subtitles/test-keys', async (route) => {
    count.keysBatch++;
    if (count.keysBatch <= 2) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'mock transport failure' }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      results: {
        subsource: { provider: 'subsource', valid: false, verdictClass: 'auth', message: 'mock invalid', latencyMs: 3 },
        subdl: { provider: 'subdl', valid: false, verdictClass: 'auth', message: 'mock invalid', latencyMs: 3 },
        wyzie: { provider: 'wyzie', valid: true, message: 'mock ok', latencyMs: 5 },
        jimaku: { provider: 'jimaku', valid: false, verdictClass: 'auth', message: 'mock invalid', latencyMs: 3 },
        subsro: { provider: 'subsro', valid: false, verdictClass: 'auth', message: 'mock invalid', latencyMs: 3 },
      },
    }) });
  });
  await page.route('**/api/subtitles/test-translation', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.provider === 'gemini') {
      count.trGemini++;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: { provider: 'gemini', valid: true, message: 'mock ok', verdictClass: 'valid', latencyMs: 42 } }) });
    }
    if (body.provider === 'openrouter') { count.trOpenrouter++; return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'mock transport failure' }) }); } // ALWAYS 500 → honest Retry chip
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ result: { provider: body.provider, valid: false, verdictClass: 'error', message: 'mock' } }) });
  });
  await page.route('**/api/subtitles/tr-models', async (route) => { count.models++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ models: [] }) }); });
  await page.route('**/api/subtitles/test-keyless', async (route) => { count.keyless++; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: {} }) }); });

  await page.goto(`${BASE}/configure`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.locator('.legal-consent-btn').click({ timeout: 15000 });
  await page.waitForSelector('.top-actions button', { timeout: 30000 });
  await sleep(1000);

  // ── login (the v4-D trigger) ──
  await page.locator('button[aria-label*="Log in with a saved configuration"]').click();
  await page.waitForSelector('#login-uuid-input', { timeout: 10000 });
  await page.fill('#login-uuid-input', uuid);
  await page.fill('#login-pw-input', PW);
  await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
  await sleep(3500); // the login suite fires: batch (aborted ×2 → retrying) + gemini test + openrouter attempt 1

  const gotoSubtitles = async () => { await page.evaluate(() => { const b = [...document.querySelectorAll('.nav-item')].find((x) => (x.textContent || '').includes('Subtitles')); if (b) b.click(); }); await sleep(800); };
  await gotoSubtitles();

  console.log('— ① login auto-test (counts + first verdicts) —');
  ok(count.keysBatch >= 1 && count.keysBatch <= 2, '① the subtitle batch fired at login and is mid-bounded-chain (per-key auto-tests would read ≥5)', `keysBatch=${count.keysBatch}`);
  ok(count.trGemini === 1, '① exactly ONE gemini test-translation (login suite only — no double-fire)', `trGemini=${count.trGemini}`);
  ok(count.trOpenrouter >= 1 && count.trOpenrouter <= 2, '① openrouter lane fired (attempt 1, maybe the +4s retry by check time)', `trOpenrouter=${count.trOpenrouter}`);
  const gemChip = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.section div')].find((d) => d.querySelector?.('span')?.textContent === 'Google Gemini API key');
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? { text: chip.textContent, cls: chip.className } : null;
  });
  ok(!!gemChip && gemChip.text === 'Valid', '① gemini chip reads Valid from the LOGIN test (no manual press)', JSON.stringify(gemChip));

  console.log('— ② self-heal: the failing subtitle batch lands Valid through the retries —');
  await sleep(11500); // chain: initial (+0.1s, 500) → +4s (500) → +10s more → 200 OK ≈ +14.2s post-login
  ok(count.keysBatch === 3, '② batch self-healed: exactly 3 logical attempts (initial + 2 spaced retries, 500s then success)', `keysBatch=${count.keysBatch}`);
  const wyzieChip = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.section div')].filter((d) => d.querySelector?.('span')?.textContent === 'Wyzie Subs');
    const chip = boxes.length ? [...boxes[boxes.length - 1].querySelectorAll('.subkey-chip')][0] : null;
    return chip ? { text: chip.textContent, cls: chip.className } : null;
  });
  ok(!!wyzieChip && wyzieChip.text === 'Valid', '② wyzie chip reads Valid after the self-heal (no fake Error)', JSON.stringify(wyzieChip));

  console.log('— ③ honest Retry (never a red lie) for the always-failing lane —');
  await sleep(1500); // openrouter chain: +0.25s, +4.25s, +14.25s → exhausted ≈ 14.3s post-login (already elapsed)
  const orChip = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.section div')].find((d) => d.querySelector?.('span')?.textContent === 'OpenRouter API key');
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? { text: chip.textContent, cls: chip.className, title: chip.getAttribute('title') } : null;
  });
  ok(!!orChip && orChip.text === 'Retry', '③ openrouter chip reads muted Retry after transport exhaustion', JSON.stringify(orChip));
  ok(!!orChip && /\bis-muted\b/.test(orChip.cls) && !/\bis-bad\b/.test(orChip.cls), '③ Retry chip carries is-muted, NOT the red is-bad class', JSON.stringify(orChip));
  ok(count.trOpenrouter === 3, '③ openrouter exactly 3 logical attempts (initial + 2 retries — bounded)', `trOpenrouter=${count.trOpenrouter}`);

  console.log('— ④ tags: (primary)/Optional gone, Keyless stays —');
  const primaryCount = await page.locator('span', { hasText: '(primary)' }).count();
  ok(primaryCount === 0, '④ zero "(primary)" spans anywhere (multi mode included)', `count=${primaryCount}`);
  const labels = await page.evaluate(() => [...document.querySelectorAll('.section span')]
    .filter((s) => /^(Google Gemini|OpenRouter) API key$/.test(s.textContent || '')).map((s) => s.textContent));
  ok(labels.includes('Google Gemini API key') && labels.includes('OpenRouter API key'), '④ labels are plain "X API key"', JSON.stringify(labels));
  // tick Custom + Google Translate: custom (keyed, empty) → NO chip at all; googletranslate → Keyless chip
  await page.locator('.sub-type-card', { hasText: 'Custom (OpenAI-compatible)' }).click();
  await sleep(400);
  await page.locator('.sub-type-card', { hasText: 'Google Translate' }).click();
  await sleep(600);
  const optionalInAi = await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.section')].find((s) => (s.querySelector('.section-title')?.textContent || '').includes('AI Translation'));
    if (!sec) return 'no-ai-section';
    return [...sec.querySelectorAll('.subkey-chip')].filter((c) => c.textContent === 'Optional').length;
  });
  ok(optionalInAi === 0, '④ zero "Optional" chips in the AI section (Custom empty box carries none)', `count=${optionalInAi}`);
  const customChips = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.section div')].find((d) => d.querySelector?.('span')?.textContent === 'Custom (OpenAI-compatible) API key');
    return card ? [...card.querySelectorAll('.subkey-chip')].length : -1;
  });
  ok(customChips === 0, '④ the empty Custom box carries NO chip at all', `chips=${customChips}`);
  const gtChip = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.section div')].find((d) => d.querySelector?.('span')?.textContent === 'Google Translate API key');
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? chip.textContent : null;
  });
  ok(gtChip === 'Keyless', '④ the keyless Google Translate box still reads Keyless', JSON.stringify(gtChip));

  console.log('— ⑤ vertical badge line (name first line = chip line) —');
  await page.locator('.sub-type-card', { hasText: 'SubtitleCat Translate' }).click(); // the LONG label
  await sleep(500);
  const align = await page.evaluate(() => {
    const names = ['Google Gemini API key', 'OpenRouter API key', 'SubtitleCat Translate API key', 'Google Translate API key', 'Custom (OpenAI-compatible) API key', 'SubSource', 'SubDL', 'Wyzie Subs', 'Jimaku', 'Subs.ro'];
    const out = [];
    for (const n of names) {
      const span = [...document.querySelectorAll('.section span')].find((s) => (s.textContent || '') === n);
      if (!span) { out.push({ n, missing: true }); continue; }
      const row = span.parentElement;
      const cluster = [...row.children].find((c) => c !== span && (c.querySelector?.('.subkey-chip') || c.querySelector?.('.subkey-link') || c.textContent === ''));
      const chip = cluster?.querySelector?.('.subkey-chip');
      const target = chip || cluster;
      if (!target) { out.push({ n, noTarget: true }); continue; }
      out.push({ n, delta: Math.round(target.getBoundingClientRect().top - span.getBoundingClientRect().top) });
    }
    return out;
  });
  const badAlign = align.filter((a) => a.missing || a.noTarget || Math.abs(a.delta) > 3);
  ok(badAlign.length === 0, '⑤ every badge top-aligns with its provider name (≤3px), incl. the wrapped SubtitleCat label', JSON.stringify(align));

  console.log('— ⑥ manual Test API key still works on top —');
  await page.locator('.section button', { hasText: 'Test API key' }).last().click();
  await sleep(2500);
  ok(count.trGemini === 2, '⑥ the manual press re-tested gemini (exactly one more request)', `trGemini=${count.trGemini}`);
  const gemChip2 = await page.evaluate(() => {
    const card = [...document.querySelectorAll('.section div')].find((d) => d.querySelector?.('span')?.textContent === 'Google Gemini API key');
    const chip = card ? [...card.querySelectorAll('.subkey-chip')][0] : null;
    return chip ? chip.textContent : null;
  });
  ok(gemChip2 === 'Valid', '⑥ gemini chip still Valid after the manual re-test', JSON.stringify(gemChip2));

  console.log('— ⑦ error surface —');
  ok(pageErrors.length === 0, '⑦ zero pageerrors', JSON.stringify(pageErrors.slice(0, 3)));
  const realErrors = consoleErrors.filter((t) => !/failed to load resource|net::/i.test(t));
  ok(realErrors.length === 0, '⑦ zero unexpected console errors (deliberate mock failures excluded)', JSON.stringify(realErrors.slice(0, 3)));

  await browser.close();
  console.log(`\nTASK474 VERIFY: ${pass} pass / ${fail} fail`);
} catch (e) {
  console.log('FATAL: ' + (e?.stack || e));
  fail++;
} finally {
  try { if (uuid) await fetch(`${BASE}/api/config/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userUUID: uuid, password: PW }), signal: AbortSignal.timeout(15000) }); } catch {}
  server.kill('SIGKILL');
}
process.exit(fail ? 1 : 0);
