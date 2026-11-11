// Task 534 — real-browser E2E (default :7788; pass a base URL to aim at production).
// Owner orders under test:
//   ① Wyzie Subs must behave EXACTLY like the other four keyed providers:
//     an EMPTY box reads the grey "Optional" chip (the Task-476 red "Invalid"
//     on a fresh configuration is retired); a PASTED key drives the real-time
//     verdict (auto-test → Invalid/Valid); the server keeps the one
//     'No key provided' empty-key contract for ALL five providers.
//   ② The regex section: FOUR tabs (Presets / Build / Pattern / Limits) — the
//     old "Use it" tab is retired with its steps merged INTO the Pattern tab
//     directly below the Checks block; the Tester rides ONLY Presets and Build
//     (hidden on Pattern and Limits, single-column law there).
// Desktop + phone regex passes, a real configure user path (throwaway account,
// created and deleted in-run), zero console errors.
// Run: node scripts/task534_wyzie_and_rx_tabs_e2e.mjs [BASE]
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
const SKIP_USER = !!process.env.SKIP_USER; // iterate the regex/server parts fast; the user path is phase D
const ONLY = process.env.ONLY || ''; // 'rx' = phases A-C only, 'user' = phase D only
const RUN_RX = ONLY !== 'user';
const RUN_USER = !SKIP_USER && ONLY !== 'rx';
setTimeout(() => { console.log('\nWATCHDOG 240s — aborting (a phase hung)'); process.exit(1); }, 240000).unref();
let pass = 0, fail = 0;
const failures = [];
function t(name, ok, got) {
  if (ok) { pass += 1; console.log('ok    ' + name); }
  else { fail += 1; failures.push(name); console.log('FAIL  ' + name + (got !== undefined ? '  (got: ' + JSON.stringify(got) + ')' : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── A. server contract: one empty-key law for all five providers ──
if (RUN_RX) {
  const r = await fetch(BASE + '/api/subtitles/test-keys', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
    body: JSON.stringify({ subsource: '', subdl: '', wyzie: '', jimaku: '', subsro: '' }),
  }).then((x) => x.json()).catch(() => null);
  const res = r?.results || {};
  const ids = ['subsource', 'subdl', 'wyzie', 'jimaku', 'subsro'];
  t('A1 test-keys route answers for all five providers', ids.every((id) => res[id]), Object.keys(res));
  t('A2 empty wyzie box → plain "No key provided" (no red auth verdict)', res.wyzie?.message === 'No key provided' && res.wyzie?.valid === false, res.wyzie);
  t('A3 the same law on every provider (one contract)', ids.every((id) => res[id]?.message === 'No key provided'),
    ids.map((id) => `${id}:${res[id]?.message}`).join(' | '));
}

const browser = await chromium.launch();

// ── B. regex page desktop 1440×900 — the Task-534 tab law ──
if (RUN_RX) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.sub.tabs button[data-tab="rx-start"]', { timeout: 30000 });
  const tabs = await page.$$eval('.sub.tabs button', (bs) => bs.map((b) => b.textContent.trim()));
  t('B1 tab row is exactly Presets/Build/Pattern/Limits', JSON.stringify(tabs) === JSON.stringify(['Presets', 'Build', 'Pattern', 'Limits']), tabs);
  t('B2 no Use-it tab button remains', !tabs.includes('Use it'), tabs);
  t('B3 Tester visible on Presets (default tab)', await page.evaluate(() => !!document.querySelector('aside.side') && !document.querySelector('aside.side').hidden));
  t('B4 two-column wrap on Presets', await page.evaluate(() => !document.querySelector('main.wrap').classList.contains('one')));

  await page.click('.sub.tabs button[data-tab="rx-build"]');
  await page.waitForTimeout(120);
  t('B5 Tester still visible on Build', await page.evaluate(() => !document.querySelector('aside.side').hidden));
  t('B6 two-column wrap on Build', await page.evaluate(() => !document.querySelector('main.wrap').classList.contains('one')));

  await page.click('.sub.tabs button[data-tab="rx-pattern"]');
  await page.waitForTimeout(120);
  const g = await page.evaluate(() => {
    const sec = document.getElementById('rx-pattern');
    const checks = document.getElementById('rx-checks');
    const howH = Array.from(sec.querySelectorAll('h3.sublbl')).find((h) => h.textContent.includes('Use it in Nuvio'));
    const aside = document.querySelector('aside.side');
    return {
      asideHidden: !!aside && aside.hidden,
      asideGone: !aside || aside.offsetParent === null,
      oneCol: document.querySelector('main.wrap').classList.contains('one'),
      steps: howH ? howH.parentElement.querySelectorAll('ol.steps li').length : 0,
      belowChecks: howH && checks ? howH.getBoundingClientRect().top > checks.getBoundingClientRect().bottom - 2 : false,
      inPattern: !!howH && sec.contains(howH),
      copyBtn: !!document.getElementById('rx-copy'),
    };
  });
  t('B7 Tester HIDDEN on Pattern', g.asideHidden && g.asideGone, g);
  t('B8 single-column law on Pattern (.wrap.one)', g.oneCol);
  t('B9 Use-it block lives INSIDE the Pattern section', g.inPattern);
  t('B10 Use-it block sits BELOW the Checks option', g.belowChecks);
  t('B11 the three Use-it steps merged', g.steps === 3, g.steps);
  t('B12 Pattern tab keeps its Copy/Clear controls', g.copyBtn);

  await page.click('.sub.tabs button[data-tab="rx-credits"]');
  await page.waitForTimeout(120);
  t('B13 Tester HIDDEN on Limits', await page.evaluate(() => { const a = document.querySelector('aside.side'); return !!a && a.hidden && a.offsetParent === null; }));
  t('B14 single-column law on Limits', await page.evaluate(() => document.querySelector('main.wrap').classList.contains('one')));
  t('B15 old rx-how section is gone from the DOM', await page.evaluate(() => !document.getElementById('rx-how')));

  // deep links
  await page.goto('about:blank');
  await page.goto(BASE + '/chip/regex.html#rx-credits', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.sub.tabs button.on', { timeout: 30000 });
  t('B16 #rx-credits deep link opens Limits', (await page.$eval('.sub.tabs button.on', (b) => b.textContent.trim())) === 'Limits');
  await page.goto('about:blank');
  await page.goto(BASE + '/chip/regex.html#rx-how', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.sub.tabs button.on', { timeout: 30000 });
  t('B17 legacy #rx-how deep link opens Pattern (merged home)', (await page.$eval('.sub.tabs button.on', (b) => b.textContent.trim())) === 'Pattern');

  // back to a tester tab restores the tester + two-column layout
  await page.click('.sub.tabs button[data-tab="rx-start"]');
  await page.waitForTimeout(120);
  t('B18 switching back to Presets restores the Tester', await page.evaluate(() => { const a = document.querySelector('aside.side'); return !!a && !a.hidden && a.offsetParent !== null; }));
  t('B19 two-column restored on Presets', await page.evaluate(() => !document.querySelector('main.wrap').classList.contains('one')));

  const rxErrs = errs.slice();
  t('B20 zero console/page errors on the regex page', rxErrs.length === 0, rxErrs.slice(0, 3));
  await ctx.close();
}

// ── C. regex page phone 390×844 — same visibility law on the stacked layout ──
if (RUN_RX) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/chip/regex.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForSelector('.sub.tabs button[data-tab="rx-start"]', { timeout: 30000 });
  t('C1 phone: Tester visible on Presets', await page.evaluate(() => { const a = document.querySelector('aside.side'); return !!a && !a.hidden; }));
  await page.click('.sub.tabs button[data-tab="rx-pattern"]');
  await page.waitForTimeout(120);
  t('C2 phone: Tester hidden on Pattern', await page.evaluate(() => { const a = document.querySelector('aside.side'); return !!a && a.hidden; }));
  t('C3 phone: Use-it steps below Checks', await page.evaluate(() => {
    const sec = document.getElementById('rx-pattern');
    const checks = document.getElementById('rx-checks');
    const howH = Array.from(sec.querySelectorAll('h3.sublbl')).find((h) => h.textContent.includes('Use it in Nuvio'));
    return !!howH && howH.getBoundingClientRect().top > checks.getBoundingClientRect().bottom - 2;
  }));
  await page.click('.sub.tabs button[data-tab="rx-build"]');
  await page.waitForTimeout(120);
  t('C4 phone: Tester back on Build', await page.evaluate(() => { const a = document.querySelector('aside.side'); return !!a && !a.hidden; }));
  await ctx.close();
}

// ── D. configure UI user path — Wyzie rides the other-4 law (real browser) ──
if (RUN_USER) {
  const pw = 'T534' + Math.random().toString(36).slice(2, 14) + '!x';
  const crRes = await fetch(BASE + '/api/user', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: pw, config: {} }),
  });
  const cr = await crRes.json().catch(() => ({}));
  t('D1 throwaway account created', crRes.ok && !!cr.uuid, crRes.status);
  if (cr.uuid) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    try {
      await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForTimeout(1800);
      const consent = page.locator('button', { hasText: 'I CONSENT' });
      if (await consent.count()) { await consent.click(); await page.waitForTimeout(800); }
      await page.locator('[aria-label*="Log in with a saved"]').first().click();
      await page.waitForSelector('#login-uuid-input', { timeout: 15000 });
      await page.fill('#login-uuid-input', cr.uuid);
      await page.fill('#login-pw-input', pw);
      await page.locator('.install-modal-actions button.primary', { hasText: 'Load' }).click();
      await page.waitForTimeout(3000);
      t('D2 login succeeded', (await page.locator('.install-modal-state p[style*="danger"]').count()) === 0);

      const burger = page.locator('.topbar-hamburger');
      if (await burger.count() && await burger.first().isVisible().catch(() => false)) { await burger.first().click(); await page.waitForTimeout(500); }
      await page.locator('button.nav-item', { hasText: 'Subtitles' }).first().click();
      await page.waitForTimeout(800);

      // The chip lives in the same provider card as the input: walk UP from the
      // input to the innermost ancestor holding a .subkey-chip (a plain
      // has(): locator matches every ancestor div — the first one is the
      // outermost container, which reads the WRONG provider's chip).
      const chipText = (label) => page.evaluate((lbl) => {
        const input = document.querySelector(`input[aria-label="${lbl} API key"]`);
        if (!input) return '';
        let n = input.parentElement;
        while (n && !n.querySelector('.subkey-chip')) n = n.parentElement;
        return n ? (n.querySelector('.subkey-chip')?.textContent || '').trim() : '';
      }, label);
      // The chips settle: on a fresh config NO box carries a key, so no auto-test
      // may fire at all (the Task-476 empty-wyzie probe is retired).
      await page.waitForTimeout(2500);
      for (const p of ['SubSource', 'SubDL', 'Wyzie Subs', 'Jimaku', 'Subs.ro']) {
        t(`D3 fresh config: ${p} chip reads Optional`, (await chipText(p)).trim() === 'Optional', await chipText(p));
      }
      // the smoke check the owner filmed: NO red Invalid anywhere on the fresh page
      const reds = await page.$$eval('.subtitles-enabled .subkey-chip', (cs) => cs.filter((c) => c.className.includes('is-bad')).length);
      t('D4 fresh config: zero red verdict chips', reds === 0, reds);

      // paste a GARBAGE wyzie key → the keyed law takes over: auto-test fires and
      // the chip lands on a REAL verdict (wyzie answers 403 → auth Invalid)
      const wyzieInput = page.locator('input[aria-label="Wyzie Subs API key"]');
      await wyzieInput.fill('wyzie-GARBAGE-KEY-534');
      let verdict = '';
      for (let i = 0; i < 30; i++) {
        await sleep(1000);
        verdict = (await chipText('Wyzie Subs')).trim();
        if (verdict && verdict !== 'Optional' && verdict !== 'Untested' && verdict !== 'Testing…') break;
      }
      t('D5 pasted key → a real verdict lands (never stuck Untested)', verdict && !['Optional', 'Untested', 'Testing…'].includes(verdict), verdict);
      t('D6 garbage wyzie key reads Invalid (auth class)', verdict === 'Invalid', verdict);
      // the other four stay Optional — untouched boxes never test
      for (const p of ['SubSource', 'SubDL', 'Jimaku', 'Subs.ro']) {
        t(`D7 ${p} stays Optional while wyzie tests`, (await chipText(p)).trim() === 'Optional', await chipText(p));
      }
      // clearing the box restores Optional (verdict dropped)
      await wyzieInput.fill('');
      await sleep(1500);
      t('D8 cleared box → back to Optional', (await chipText('Wyzie Subs')).trim() === 'Optional', await chipText('Wyzie Subs'));

      const uiErrs = errs.filter((e) => !/favicon/.test(e));
      t('D9 zero console/page errors on the configure path', uiErrs.length === 0, uiErrs.slice(0, 3));
    } finally {
      await ctx.close();
      const del = await fetch(`${BASE}/api/config/delete-user/${encodeURIComponent(cr.uuid)}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }),
      }).catch(() => null);
      console.log(del && del.ok ? 'ok    throwaway account deleted' : 'note  account deletion returned ' + (del ? del.status : 'network error'));
    }
  }
}

await browser.close();
console.log(`\nTASK-534 E2E: ${pass} ok, ${fail} FAIL`);
process.exit(fail === 0 ? 0 : 1);
