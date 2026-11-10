// Task 523 — REAL typing-latency measurement for the per-source caps drawer search
// (owner: "the search is too slow typing even i have finished typing its too slow
// to type, fix this latency error for per source cap in source sections").
// Measures, on the LIVE page (default :7788; pass a base URL to aim at production):
//   (1) PER-KEYSTROKE ECHO ms — the time between a keypress and the typed character
//       actually appearing in the search input (rAF-polled in-page; the controlled
//       input only shows a character after React re-renders, so this number IS the
//       perceived typing lag);
//   (2) SETTLE ms — the time from the last keystroke until the filtered result list
//       is correct on screen ("even i have finished typing" tail);
//   (3) LONG TASKS during the typing window (main-thread blocks > 50ms — the
//       "freezing, buffering" feel);
//   (4) result-set law spot checks (drawer "4k" → name matches only; Clear → all).
// Usage: node scripts/task523_search_latency.mjs [baseURL]
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const browser = await chromium.launch();
const entries = await (await fetch(BASE + '/sources.json')).json();
console.log(`registry: ${entries.length} sources`);

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

// ---------- boot: consent → Sources tab → open the per-source caps drawer ----------
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
const consent = page.locator('button', { hasText: 'I CONSENT' });
if (await consent.count()) await consent.click();
await page.waitForTimeout(1200);
await page.locator('button', { hasText: 'Sources' }).first().click();
await page.waitForSelector('.provider-grid .provider-card', { timeout: 20000 });
await page.locator('.quality-drawer-toggle').dispatchEvent('click');
await page.waitForSelector('.quality-drawer:not([hidden])', { timeout: 6000 });
// wait for the full ramp (all sections mounted) before typing — the realistic state
await page.waitForFunction((n) => document.querySelectorAll('.quality-drawer-section').length === n, entries.length, { timeout: 15000 });
ok(`drawer fully ramped (${entries.length} sections mounted)`);

// ---------- install the in-page echo probe ----------
// keydown records t0 + the value before; a rAF loop fires every frame and logs the
// moment the input's value actually changes — the delta IS the echo latency.
await page.evaluate(() => {
  const el = document.querySelector('.quality-drawer-search input');
  const log = [];
  window.__echoLog = log;
  let pending = null;
  el.addEventListener('keydown', (e) => {
    if (e.key.length !== 1 && e.key !== 'Backspace') return;
    pending = { key: e.key, t0: performance.now(), before: el.value };
  }, true);
  const tick = () => {
    if (pending && el.value !== pending.before) {
      pending.echo = Math.round(performance.now() - pending.t0);
      log.push(pending);
      pending = null;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__longtasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__longtasks.push(Math.round(e.duration));
    }).observe({ entryTypes: ['longtask'] });
  } catch { /* engines without longtask — fine, the array just stays empty */ }
});

// ---------- (1) per-keystroke echo: type "stream" char by char ----------
// a REAL click to move focus into the search field (dispatchEvent clicks don't focus)
await page.locator('.quality-drawer-search input').click();
const TYPED = 'stream';
let tLastKey = 0;
for (const ch of TYPED) {
  await page.keyboard.type(ch);
  tLastKey = Date.now();
  await page.waitForTimeout(70); // a fast human typist pace
}
const echoLog = await page.evaluate(() => window.__echoLog);
const echoes = echoLog.map((e) => e.echo);
assert(echoes.length === TYPED.length,
  `echo probe caught every keystroke (${echoes.length}/${TYPED.length})`);
console.log(`      per-keystroke echo ms: [${echoes.join(', ')}]  median=${median(echoes)} max=${Math.max(...echoes)}`);
assert(median(echoes) < 30, `typing echo is instant (median ${median(echoes)}ms < 30ms)`);
assert(Math.max(...echoes) < 80, `no keystroke freezes the input (max ${Math.max(...echoes)}ms < 80ms)`);

// ---------- (2) settle: the list reflects the query shortly after typing stops ----------
const settleMs = await (async () => {
  // keep polling from the moment the last key landed until the list is the final one
  const expected = await page.evaluate((q) => {
    const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    // mirror of the drawer law: tokens fold; "streaming" is NOT a resolution tag,
    // so all three buckets apply; every token must match name/id prefix/contains
    // or tag contains (no tags contain "streaming" in this registry, so = name/id contains)
    const entries = window.__registry_probe || [];
    return null;
  }, TYPED);
  // simpler + honest: wait until the section count STOPS changing for 300ms
  const t0 = Date.now();
  let prev = -1, stableAt = 0;
  while (Date.now() - t0 < 5000) {
    const n = await page.locator('.quality-drawer-section').count();
    if (n !== prev) { prev = n; stableAt = Date.now(); }
    else if (Date.now() - stableAt > 300) break;
    await page.waitForTimeout(60);
  }
  return stableAt - tLastKey;
})();
console.log(`      settle after last keystroke: ${settleMs}ms (list stable at ${await page.locator('.quality-drawer-section').count()} sections)`);
assert(settleMs < 800, `the list settles right after typing stops (${settleMs}ms < 800ms)`);
const settledCount = await page.locator('.quality-drawer-section').count();
assert(settledCount > 0 && settledCount < entries.length,
  `"stream" really filters (not the tag-denied empty case): ${settledCount}/${entries.length} sections`);

// ---------- (3) long tasks during a fresh typing window ----------
const longBefore = await page.evaluate(() => window.__longtasks.length);
const t2 = Date.now();
await page.locator('[aria-label="Clear per-source caps search"]').click();
await page.waitForTimeout(400);
const cleared = await page.locator('.quality-drawer-section').count();
const clearMs = Date.now() - t2;
assert(cleared === entries.length, `Clear restores the whole drawer (${cleared}/${entries.length})`);
console.log(`      clear+restore round trip: ${clearMs}ms`);
const typed2 = 'anime';
await page.locator('.quality-drawer-search input').click();
for (const ch of typed2) { await page.keyboard.type(ch); tLastKey = Date.now(); await page.waitForTimeout(70); }
await page.waitForTimeout(900); // let the debounced commit + mount land
const longtasks = await page.evaluate((n) => window.__longtasks.slice(n), longBefore);
const longest = longtasks.length ? Math.max(...longtasks) : 0;
console.log(`      long tasks (>50ms) during typing windows: ${longtasks.length} (longest ${longest}ms)`);
// regression law (Task 522): non-resolution tags still match — "anime" returns its tag bucket
const drawerAnime = await page.locator('.quality-drawer-section .quality-drawer-heading').allTextContents();
const wantAnime = entries.filter((e) => (e.tags || []).some((t) => t.toLowerCase().includes('anime'))).map((e) => e.label);
assert(wantAnime.length > 0 && JSON.stringify([...drawerAnime].sort()) === JSON.stringify([...wantAnime].sort()),
  `drawer "anime" still matches the tag bucket (${drawerAnime.length} sections)`);

// ---------- (4) resolution-tag law spot check after all the typing ----------
await page.locator('[aria-label="Clear per-source caps search"]').click();
await page.waitForTimeout(450);
const input = page.locator('.quality-drawer-search input');
await input.fill('4k');
await page.waitForTimeout(500);
const drawer4k = await page.locator('.quality-drawer-section .quality-drawer-heading').allTextContents();
const tagOnly4K = entries.filter((e) => (e.tags || []).includes('4K') && !(`${e.label} ${e.id}`.toLowerCase().includes('4k')));
const nameMatch4K = entries.filter((e) => `${e.label} ${e.id}`.toLowerCase().includes('4k'));
assert(drawer4k.length === nameMatch4K.length, `drawer "4k" == name matches only (${drawer4k.length}, expected ${nameMatch4K.length})`);
let absent = true;
for (const e of tagOnly4K) if (drawer4k.includes(e.label)) { absent = false; break; }
assert(absent, `tag-only 4K sources stay absent (checked ${tagOnly4K.length} of them)`);

// ---------- (5) the owner's-device approximation: typing under 4× CPU throttling ----------
// The complaint ("too slow to type even after finishing") comes from a slower device.
// CDP CPU throttling approximates it: with the old CONTROLLED input every keystroke
// forced a full drawer re-render, so throttle multiplies the echo; with the fix the
// echo path is pure browser (zero React work per key) and must stay fast.
{
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.locator('[aria-label="Clear per-source caps search"]').click();
  await page.waitForTimeout(600);
  await page.evaluate(() => { window.__echoLog.length = 0; window.__longtasks.length = 0; });
  await page.locator('.quality-drawer-search input').click();
  const tThrottle = Date.now();
  for (const ch of 'dubbed') { await page.keyboard.type(ch); tLastKey = Date.now(); await page.waitForTimeout(70); }
  const typedMs = Date.now() - tLastKey; // from last key to (soon) debounce fire
  const thEcho = (await page.evaluate(() => window.__echoLog)).map((e) => e.echo);
  await page.waitForTimeout(900); // let the single debounced commit land
  const thLong = await page.evaluate(() => window.__longtasks.slice());
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  assert(thEcho.length === 6, `throttled echo probe caught every keystroke (${thEcho.length}/6)`);
  console.log(`      echo ms at 4× CPU throttle: [${thEcho.join(', ')}]  median=${median(thEcho)} max=${Math.max(...thEcho)}`);
  assert(median(thEcho) < 40, `typing echo stays near-native even at 4× throttle (median ${median(thEcho)}ms < 40ms)`);
  console.log(`      long tasks >50ms during the throttled TYPING window (before the settle): counted after the settle — ${thLong.length} total in window incl. the one debounced commit`);
  assert(thLong.filter((d) => d > 50).length <= 2,
    `at most the ONE debounced commit is heavy at 4× throttle (${thLong.filter((d) => d > 50).length} long tasks; per-keystroke renders would be ~6)`);
  const thCount = await page.locator('.quality-drawer-section').count();
  assert(thCount < entries.length && thCount >= 0, `throttled search still filters ("dubbed" → ${thCount} sections)`);
}

assert(!errors.length, `zero console/page errors${errors.length ? ' — ' + errors.slice(0, 3).join(' | ') : ''}`);

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nTASK-523 LATENCY CHECKS GREEN');
process.exit(fails ? 1 : 0);
