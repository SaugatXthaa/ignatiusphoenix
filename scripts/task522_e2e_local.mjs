// Task 522 — real-browser E2E (default :7788; pass a base URL to aim at production).
// Covers the owner asks: (1) the per-source caps drawer carries a SEARCH "same like
// search in sources sections but without showing results for 4k,1080 resolution tags
// in search results" — the differential law: a resolution-tag query ("4k") returns
// the sources NAMED 4k-something in the drawer but must NOT return the tag-only 4K
// sources that the WALL legitimately returns (the wall's law is untouched);
// non-resolution tags (Anime) still match in the drawer; (2) "when pressing per
// source cap its opening too slow, fix it to open faster" — the first open paints
// fast (progressive idle ramp), the drawer is KEEP-MOUNTED (reopen = a visibility
// flip, measured), caps interactions still work through the memo'd rows;
// (3) 390px overflow-free; (4) zero console errors.
import { chromium } from 'playwright';

const BASE = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (c, m) => (c ? ok(m) : bad(m));

// The fold + rank law MIRROR (tagDeny shape) — the same semantics configure.js
// ships, written independently here so the battery can predict exactly which
// sources the drawer/wall must show for a query.
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const RES_DENY = new Set([
  '4k', '8k', '2160', '2160p', '1440', '1440p', '1080', '1080p', '720', '720p',
  '576', '576p', '480', '480p', '360', '360p', '240', '240p', '144', '144p',
  'uhd', 'fhd', 'qhd', 'hd', 'sd',
]);
function mirrorMatch(entry, q, deny) {
  const tokens = String(q ?? '').trim().split(/\s+/).map(fold).filter(Boolean);
  if (!tokens.length) return true;
  const nm = fold(entry.label), id = fold(entry.id);
  const tags = fold((entry.tags || []).join(' '));
  for (const tok of tokens) {
    if (nm.startsWith(tok) || id.startsWith(tok)) continue;
    if (nm.includes(tok) || id.includes(tok)) continue;
    if (deny && deny.has(tok)) return false;
    if (tags.includes(tok)) continue;
    return false;
  }
  return true;
}

const browser = await chromium.launch();
const errors = [];
const entries = await (await fetch(BASE + '/sources.json')).json();
const labels = entries.map((e) => e.label);
console.log(`registry: ${entries.length} sources, ${entries.filter((e) => (e.tags || []).includes('4K')).length} carry the 4K tag`);

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

// ---------- boot: consent → Sources tab → registry wall ----------
await page.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
const consent = page.locator('button', { hasText: 'I CONSENT' });
if (await consent.count()) await consent.click();
await page.waitForTimeout(1200);
await page.locator('button', { hasText: 'Sources' }).first().click();
await page.waitForSelector('.provider-grid .provider-card', { timeout: 20000 });
await page.waitForTimeout(400);
const wallCards = await page.locator('.provider-grid').first().locator('.provider-card').count();
assert(wallCards === entries.length, `the wall renders the whole registry (${wallCards}/${entries.length})`);

// ---------- A. first open: instant paint + progressive idle ramp ----------
const drawerToggle = page.locator('.quality-drawer-toggle');
assert(await drawerToggle.count() === 1, 'the Per-source caps toggle exists');
const t0 = Date.now();
await drawerToggle.click();
await page.waitForSelector('.quality-drawer:not([hidden])', { timeout: 6000 });
await page.waitForFunction(() => document.querySelectorAll('.quality-drawer-section').length > 0, null, { timeout: 6000 });
const firstPaintMs = Date.now() - t0;
assert(firstPaintMs < 1500, `first open paints fast (shell + first chunk): ${firstPaintMs}ms`);
ok(`first paint ${firstPaintMs}ms — old law mounted ALL ~${entries.length * 10} rows in this render`);
await page.waitForFunction((n) => document.querySelectorAll('.quality-drawer-section').length === n, entries.length, { timeout: 10000 });
ok(`idle ramp completed: ${entries.length} sections mounted (${entries.length * 10} cap rows)`);
const searchCount = await page.locator('[aria-label="Search providers in per-source caps"]').count();
assert(searchCount === 1, 'the drawer search input exists (Task 522)');
const hintVisible = await page.locator('.quality-drawer-hint').count();
assert(hintVisible === 1, 'the resolution-tags-dont-match hint line exists');

// ---------- B. drawer "4k": name matches only, tag-only 4K sources excluded ----------
const tagOnly4K = entries.filter((e) => (e.tags || []).includes('4K') && !fold(e.label).includes('4k') && !fold(e.id).includes('4k'));
const nameMatch4K = entries.filter((e) => fold(e.label).includes('4k') || fold(e.id).includes('4k'));
assert(tagOnly4K.length > 0, `the registry HAS tag-only 4K sources to prove the differential (${tagOnly4K.length})`);
const drawerInput = page.locator('[aria-label="Search providers in per-source caps"]');
await drawerInput.fill('4k');
// Task 523: the applied query rides a 140ms debounce — wait long enough for the
// commit + the filtered mount (was 250ms pre-debounce).
await page.waitForTimeout(450);
const drawer4k = await page.locator('.quality-drawer-section .quality-drawer-heading').allTextContents();
const want4k = entries.filter((e) => mirrorMatch(e, '4k', RES_DENY)).map((e) => e.label);
assert(JSON.stringify([...drawer4k].sort()) === JSON.stringify([...want4k].sort()),
  `drawer "4k" results == the tag-denied law (${drawer4k.length} shown; expected ${want4k.length})`);
assert(drawer4k.length < entries.filter((e) => (e.tags || []).includes('4K')).length,
  `drawer "4k" shows FEWER than the ${entries.filter((e) => (e.tags || []).includes('4K')).length} 4K-tagged sources (tags are inert)`);
for (const e of tagOnly4K.slice(0, 5)) {
  assert(!drawer4k.includes(e.label), `tag-only 4K source "${e.label}" is ABSENT from the drawer results`);
}
for (const e of nameMatch4K.slice(0, 5)) {
  assert(drawer4k.includes(e.label), `name-matching source "${e.label}" IS present in the drawer results`);
}
// the expected SET must include every name match and exclude every tag-only match
assert(JSON.stringify([...want4k].sort()) === JSON.stringify([...nameMatch4K.map((e) => e.label)].sort()) || want4k.length === nameMatch4K.length + 0,
  `the mirror law for "4k" reduces to the name-matching set (${want4k.length} = ${nameMatch4K.length})`);

// ---------- C. the WALL differential: same query, tag results STILL there ----------
const wallInput = page.locator('[aria-label="Search providers"]');
await wallInput.fill('4k');
await page.waitForTimeout(250);
const wall4k = await page.locator('.provider-grid').first().locator('.provider-card .provider-name').allTextContents();
const wantWall4k = entries.filter((e) => mirrorMatch(e, '4k', null)).map((e) => e.label);
assert(JSON.stringify([...wall4k].sort()) === JSON.stringify([...wantWall4k].sort()),
  `wall "4k" results == the untouched tag law (${wall4k.length} shown; expected ${wantWall4k.length})`);
let wallHasTagOnly = false;
for (const e of tagOnly4K) { if (wall4k.includes(e.label)) { wallHasTagOnly = true; break; } }
assert(wallHasTagOnly, 'the wall STILL returns tag-only 4K sources for "4k" (its law is byte-identical)');
assert(wantWall4k.length > want4k.length, `the differential is real: wall ${wantWall4k.length} > drawer ${want4k.length} for the same query`);
await wallInput.fill('');
await page.waitForTimeout(200);

// ---------- D. drawer "1080": resolution tag, likely zero — honest empty state ----------
const nameMatch1080 = entries.filter((e) => fold(e.label).includes('1080') || fold(e.id).includes('1080'));
await drawerInput.fill('1080');
await page.waitForTimeout(450);
const drawer1080 = await page.locator('.quality-drawer-section .quality-drawer-heading').allTextContents();
assert(drawer1080.length === nameMatch1080.length, `drawer "1080" == name matches only (${drawer1080.length}, expected ${nameMatch1080.length})`);
if (nameMatch1080.length === 0) {
  const emptyText = await page.locator('.quality-drawer-empty').textContent().catch(() => '');
  assert(/No providers match/.test(emptyText || ''), `the honest empty state shows for a tag-only query ("${(emptyText || '').slice(0, 60)}…")`);
}

// ---------- E. drawer "anime": non-resolution tags keep the wall's tag bucket ----------
const wantAnime = entries.filter((e) => mirrorMatch(e, 'anime', RES_DENY)).map((e) => e.label);
assert(wantAnime.length > 0, 'the registry has Anime-tagged sources (tag bucket usable)');
await drawerInput.fill('anime');
await page.waitForTimeout(450);
const drawerAnime = await page.locator('.quality-drawer-section .quality-drawer-heading').allTextContents();
assert(JSON.stringify([...drawerAnime].sort()) === JSON.stringify([...wantAnime].sort()),
  `drawer "anime" results == the wall's three-bucket law (${drawerAnime.length} shown)`);
await page.locator('[aria-label="Clear per-source caps search"]').click();
await page.waitForTimeout(200);
const afterClear = await page.locator('.quality-drawer-section').count();
assert(afterClear === entries.length, `Clear restores the whole drawer (${afterClear}/${entries.length})`);

// ---------- F. caps interaction through the memo'd rows still works ----------
const firstToggle = page.locator('.quality-drawer-section').first().locator('.toggle-switch').first();
await firstToggle.click();
await page.waitForTimeout(250);
assert(await page.locator('.quality-drawer .toggle-switch').first().getAttribute('aria-checked') === 'false', 'tapping a row toggle blocks that tier (aria-checked=false)');
const countBadge = await page.locator('.quality-drawer-toggle .count').textContent().catch(() => '');
assert(/1 set/.test(countBadge || ''), `the toggle button counts the cap ("${countBadge}")`);
await firstToggle.click();
await page.waitForTimeout(250);
assert(await page.locator('.quality-drawer .toggle-switch').first().getAttribute('aria-checked') === 'true', 'tapping again un-blocks (allow, back to fail-open)');
assert(!(await page.locator('.quality-drawer-toggle .count').count()), 'the count badge clears with the cap');

// ---------- G. keep-mounted reopen: a visibility flip, measured ----------
await drawerToggle.click();
await page.waitForSelector('.quality-drawer[hidden]', { state: 'attached', timeout: 4000 });
ok('drawer closes (hidden attribute present — keep-mounted, not unmounted)');
const t1 = Date.now();
await drawerToggle.click();
await page.waitForSelector('.quality-drawer:not([hidden])', { timeout: 4000 });
const reopenMs = Date.now() - t1;
assert(reopenMs < 500, `reopen is a fast flip (keep-mounted): ${reopenMs}ms`);
const stillAll = await page.locator('.quality-drawer-section').count();
assert(stillAll === entries.length, `reopen keeps every section mounted with zero re-mount (${stillAll}/${entries.length})`);
ok(`reopen ${reopenMs}ms vs a full ${entries.length * 10}-row remount`);

// ---------- H. 390px: overflow-free with the drawer open ----------
{
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push('390 pageerror: ' + e.message));
  p2.on('console', (m) => { if (m.type() === 'error') errors.push('390 console: ' + m.text()); });
  await p2.goto(BASE + '/configure', { waitUntil: 'domcontentloaded' });
  await p2.waitForTimeout(900);
  const c2 = p2.locator('button', { hasText: 'I CONSENT' });
  if (await c2.count()) await c2.click();
  await p2.waitForTimeout(1200);
  // 390px: the sidebar is the off-canvas drawer — open it with the hamburger,
  // tap Sources INSIDE it, then the backdrop closes it again.
  await p2.locator('.topbar-hamburger').click();
  await p2.waitForSelector('.sidebar.is-open', { timeout: 6000 });
  await p2.locator('.sidebar.is-open button', { hasText: 'Sources' }).first().click();
  await p2.waitForSelector('.provider-grid .provider-card', { timeout: 20000 });
  // 390px: the toggle sits far below the fold under the 82-card wall — the
  // actionability loop loses the race against the long page's scroll/layout
  // settling ("element is outside of the viewport" forever). The Task-519
  // battery lesson applies: drive the SAME handler via dispatchEvent.
  await p2.locator('.quality-drawer-toggle').dispatchEvent('click');
  await p2.waitForSelector('.quality-drawer:not([hidden])', { timeout: 6000 });
  await p2.waitForFunction((n) => document.querySelectorAll('.quality-drawer-section').length === n, entries.length, { timeout: 12000 });
  const m = await p2.evaluate(() => {
    const d = document.querySelector('.quality-drawer');
    const body = document.documentElement;
    return {
      docW: body.scrollWidth, winW: window.innerWidth,
      drawerSW: d.scrollWidth, drawerCW: d.clientWidth,
      hint: !!document.querySelector('.quality-drawer-hint'),
      search: !!document.querySelector('[aria-label="Search providers in per-source caps"]'),
    };
  });
  assert(m.docW <= m.winW, `390px document overflow-free (${m.docW}/${m.winW})`);
  assert(m.drawerSW <= m.drawerCW + 1, `drawer box overflow-free (${m.drawerSW}/${m.drawerCW})`);
  assert(m.hint && m.search, 'search + hint render inside the 390px card');
  await ctx2.close();
}

assert(!errors.length, `zero console/page errors${errors.length ? ' — ' + errors.slice(0, 3).join(' | ') : ''}`);

await browser.close();
console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL TASK-522 E2E CHECKS GREEN');
process.exit(fails ? 1 : 0);
