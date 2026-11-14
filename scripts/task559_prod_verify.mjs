// Task 559 production verify — the owner's flows on the LIVE deploy, read-only
// (the publish is INTERCEPTED — nothing ever reaches GitHub from this probe).
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
setTimeout(() => { console.log('\nWATCHDOG 600s'); process.exit(1); }, 600000).unref();
let pass = 0, fail = 0; const failures = [];
const t = (n, ok, got) => { if (ok) { pass++; console.log('ok    ' + n); } else { fail++; failures.push(n); console.log('FAIL  ' + n + (got !== undefined ? '  (got: ' + JSON.stringify(got).slice(0, 240) + ')' : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FIXED_PACK = JSON.stringify(JSON.parse(readFileSync('/home/z/my-project/download/PhoeniX_badge_language_subtitle_fixed_task559.json', 'utf8')));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });

let gistReq = null;
await page.route('**/api.github.com/gists**', async (route) => {
  gistReq = { url: route.request().url(), method: route.request().method(), body: route.request().postData() || '' };
  await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'prodprobe559', owner: { login: 'PhoeniXOwner' }, history: [{ version: 'prod559' }] }) });
});

await page.goto(BASE + '/chip/', { waitUntil: 'domcontentloaded' });
await sleep(2500);
t('P1 the live chip boots on v=48 with no banner', await page.evaluate(() => document.documentElement.dataset.v === '48' && !document.querySelector('.chip-banner')), await page.evaluate(() => document.documentElement.dataset.v));
t('P2 the live manifest rides 1.9.356', (await (await fetch(BASE + '/manifest.json')).json()).version === '1.9.356');

await page.click('#btn-import-toggle');
await page.fill('#import-text', FIXED_PACK);
await page.click('#btn-import-paste');
await sleep(2000);
t('P3 the FIXED pack imports clean on production (no categories created)',
  /Imported 220 badges into your existing categories .*No new categories were created/.test(await page.evaluate(() => document.querySelector('#toast')?.textContent || '')),
  (await page.evaluate(() => document.querySelector('#toast')?.textContent || '')).slice(0, 120));

await page.evaluate(() => document.querySelector('.sub.tabs button[data-tab="export"]')?.click());
await sleep(1500);
t('P4 the live health check shows ZERO invalid patterns after the fixed import',
  !/Invalid pattern/.test(await page.evaluate(() => document.querySelector('#health')?.textContent || '')),
  (await page.evaluate(() => document.querySelector('#health')?.textContent || '')).slice(0, 160));

/* P5 the cross-match matrix through the LIVE preview engine */
const matrix = [
  ['Movie.2023.1080p.BluRay.Japanese.x264-GRP', ['Japanese'], ['Japanese Subtitles']],
  ['Movie.2023.1080p.Japanese.Subs-GRP', ['Japanese Subtitles'], ['Japanese']],
  ['Movie.2023.engsub.1080p', ['English (US) Subtitles'], ['English (US)']],
  ['Movie.2023.UK.English.1080p', ['English (UK)'], ['English (US)']],
  ['Anime.S01.VOSTFR.1080p-GRP', ['French Subtitles'], ['French']],
  ['Movie.2023.Multi.Subs.1080p', [], ['Multi']],
];
await page.evaluate((titles) => {
  const ta = document.querySelector('#titles');
  ta.value = titles.join('\n');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}, matrix.map((m) => m[0]));
await sleep(1500);
const lit = await page.evaluate(() => [...document.querySelectorAll('#cards .card')].map((c) => ({
  badges: [...c.querySelectorAll('.b [data-name], .b img, .b span')].map((n) => n.getAttribute('data-name') || n.alt || n.textContent?.trim()).filter(Boolean),
})));
let mxOk = true; const mxGot = [];
for (let i = 0; i < matrix.length; i++) {
  const [, on, off] = matrix[i];
  const names = lit[i] ? lit[i].badges : [];
  const has = (n) => names.some((x) => x === n);
  if (!on.every(has) || !off.every((n) => !has(n))) { mxOk = false; mxGot.push({ want: matrix[i], got: names }); }
}
t('P5 the live preview proves language-only vs subtitles-only (6 title orders)', mxOk, JSON.stringify(mxGot).slice(0, 300));

/* P6 Copy JSON = FULL pack on the clipboard */
await page.evaluate(() => document.querySelector('#btn-copy')?.click());
await sleep(2000);
const clip = await page.evaluate(() => navigator.clipboard.readText());
t('P6 Copy JSON puts the FULL pack on the clipboard on the live deploy',
  clip.length > 100000 && (() => { try { return JSON.parse(clip).filters.length === 220; } catch { return false; } })(), `clip=${clip.length}`);

/* P7 Download JSON byte-equal + name */
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
  page.evaluate(() => document.querySelector('#btn-download')?.click()),
]);
if (download) {
  const full = readFileSync(await download.path(), 'utf8');
  t('P7 Download JSON is byte-equal to the clipboard copy, named stream-badge.json',
    full === clip && download.suggestedFilename() === 'stream-badge.json', `${download.suggestedFilename()} same=${full === clip}`);
} else t('P7 Download JSON', false, 'no download');

/* P8 the publish CREATE body carries NO null entry (the 422 root cause, live bytes) */
await page.fill('#gist-token', 'f'.repeat(44));
const btnBefore = await page.evaluate(() => document.querySelector('#btn-url')?.textContent);
await page.evaluate(() => document.querySelector('#btn-url')?.click());
await sleep(3000);
let body = null; try { body = JSON.parse(gistReq.body); } catch { /* below */ }
t('P8 the live publish CREATE: PhoeniX file present, chip-badges.json ABSENT (PATCH-only now), public:true',
  !!body && gistReq.method === 'POST' && !!body.files['PhoeniX-badges.json'] && !('chip-badges.json' in body.files) && body.public === true,
  gistReq ? `${gistReq.method} ${Object.keys(body?.files || {}).join(',')}` : 'no request');
t('P9 the live label flips Publish to Gist → Update Gist after the create',
  btnBefore === 'Publish to Gist' && (await page.evaluate(() => document.querySelector('#btn-url')?.textContent)) === 'Update Gist', btnBefore);

/* P10 the eye is visible in BOTH states on the live bytes */
const eye = await page.evaluate(() => {
  const e = document.querySelector('#gist-eye'), tok = document.querySelector('#gist-token');
  const read = () => { const cs = getComputedStyle(e); return { color: cs.color, bg: cs.backgroundColor, pressed: e.getAttribute('aria-pressed'), type: tok.type }; };
  const off = read(); e.click(); const on = read(); e.click(); const off2 = read();
  return { off, on, off2 };
});
const vis = (s) => s.color === 'rgb(244, 244, 245)' && s.bg !== 'rgba(0, 0, 0, 0)';
t('P10 the eye is bright on a surface when OFF and pressed-white when ON (live bytes)',
  vis(eye.off) && vis(eye.off2) && eye.on.pressed === 'true', JSON.stringify(eye));

t('P11 ZERO console/page errors across the whole live flow', errors.length === 0, JSON.stringify(errors));

await ctx.close();
await browser.close();
console.log(`\n${pass}/${pass + fail} green`);
if (fail) { console.log('FAILURES:\n- ' + failures.join('\n- ')); process.exit(1); }
