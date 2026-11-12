// Task 511 — chip internal consistency audit (verification-only, no repo changes).
// Checks, against the SHIPPED chip/ tree:
//   1. every local href/src referenced by index.html / regex.html (formatter.html removed in Task 512)
//      resolves to a real file (relative resolution against each page's dir);
//   2. the credits targets are GONE (Task 538: owner removed every credit note and credit
//      section — footer, credit-list, borrow-credit — and app.js no longer writes into them);
//   3. catalog.js artwork references (badges/<design>/<id>.png) resolve on disk;
//   4. chip's sub-nav anchor targets exist per page (start/style/badges/export...).
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const CHIP = resolve(process.cwd(), 'chip');
let fails = 0;
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const ok = (m) => console.log('ok    ' + m);

// ---- 1. local asset references resolve ----
for (const page of ['index.html', 'regex.html']) {
  const html = readFileSync(join(CHIP, page), 'utf8');
  const refs = [...html.matchAll(/(?:href|src)="([^"#?]+)(?:\?[^"]*)?"/g)]
    .map((m) => m[1])
    .filter((u) => !/^(https?:|data:|mailto:|#|\/\/)/.test(u));
  const missing = refs.filter((r) => !existsSync(join(CHIP, r)));
  if (missing.length) bad(`${page}: missing local refs → ${missing.join(', ')}`);
  else ok(`${page}: ${refs.length} local refs all resolve`);
}

// ---- 2. the credits targets are GONE (Task 538 owner order) ----
const idx = readFileSync(join(CHIP, 'index.html'), 'utf8');
for (const id of ['credit-list', 'borrow-credit', 'credits']) {
  if (new RegExp(`id="${id}"`).test(idx)) bad(`#${id} still present — the Task-538 credits removal is incomplete`);
  else ok(`#${id} absent from the DOM (Task 538: credit sections removed)`);
}
if (/<footer id="credits"/.test(idx)) bad('footer#credits still in the DOM');
else ok('no credits footer in the DOM');
const appjs = readFileSync(join(CHIP, 'app.js'), 'utf8');
if (/renderCredits|#credit-list|#borrow-credit/.test(appjs)) bad('app.js still references the removed credits targets');
else ok('app.js carries no credits render path');
// the sub-nav must NOT link to #credits (owner-ordered link removal, kept from Task 511)
const navLeak = /<nav class="sub"[^>]*>[\s\S]*?<\/nav>/.exec(idx)?.[0] ?? '';
if (/href="#credits"/.test(navLeak)) bad('index.html sub-nav still links #credits');
else ok('index.html sub-nav carries no Credits link');

// ---- 3. catalog.js artwork paths resolve on disk ----
const cat = readFileSync(join(CHIP, 'catalog.js'), 'utf8');
const art = [...cat.matchAll(/["']badges\/([a-z0-9-]+)\/([a-z0-9-]+)\.png["']/g)];
const missingArt = art.filter(([, d, f]) => !existsSync(join(CHIP, 'badges', d, `${f}.png`)));
const designs = new Set(art.map((m) => m[1]));
if (missingArt.length) bad(`catalog artwork missing on disk: ${missingArt.length} e.g. ${missingArt.slice(0, 3).map((m) => m[0]).join(', ')}`);
else ok(`catalog.js: ${art.length} artwork refs across ${designs.size} designs all resolve on disk`);

// ---- 4. sub-nav targets exist per page (Task 514: index.html is a TAB bar now) ----
for (const page of ['index.html', 'regex.html']) {
  const html = readFileSync(join(CHIP, page), 'utf8');
  const nav = /<nav class="sub[^"]*"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  const anchors = [...nav.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  const missing = anchors.filter((a) => !new RegExp(`id="${a}"`).test(html));
  if (missing.length) bad(`${page}: sub-nav anchors missing targets → ${missing.join(', ')}`);
  else ok(`${page}: ${anchors.length} sub-nav anchors all resolve`);
  if (page === 'index.html') {
    const tabs = [...nav.matchAll(/data-tab="([^"]+)"/g)].map((m) => m[1]);
    const tabMiss = tabs.filter((t) => !new RegExp(`id="${t}"`).test(html));
    if (!tabs.length) bad('index.html: no data-tab buttons found (Task 514 tab bar missing)');
    else if (tabMiss.length) bad(`index.html: tabs without target sections → ${tabMiss.join(', ')}`);
    else ok(`index.html: ${tabs.length} section tabs (Start/Style/Badges/Export) all target real sections`);
  }
}

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL CONSISTENCY CHECKS GREEN');
process.exit(fails ? 1 : 0);
