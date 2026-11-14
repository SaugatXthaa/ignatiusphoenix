// Task 511 — local/production surface probe battery (verification-only).
// Usage: node scripts/task511_surface_probe.mjs <baseURL>
// Verifies, one by one:
//   1. /manifest.json VERSION
//   2. /chip/ HTML policy: XFO, CSP (frame-ancestors/script-src hash/style/img/connect/font/object/base-uri), COOP/COEP/CORP
//   3. NO credits footer at all in served index.html (Task 538 removal) + no Credits nav link
//   4. chip assets 200 (style.css, app.js, catalog.js, regex.html, formatter.css — regex.html deps stay) + formatter.html GONE (404, Task 512) + the chip formatter ENGINE files GONE (404, Task 543)
//   5. artwork 200 + image/png + Task-512 immutable cache law (badges/* + ?v= assets)
//   6. /chip/regex.html also carries the chip policy (branch law)
//   7. dashboard /configure: XFO + dashboard CSP + Task-354 buster on configure.js; Stream Badge markers incl. NO Open-full-page on the badges pane (Task 512)
//   8. dashboard CSP bytes must NOT have grown (connect-src unchanged: 'self' https://fonts.googleapis.com)
//   9. Task 514: real section tabs (no .here label beside Start), editor + preview INSIDE the Badges tab, per-catalogue + ADD, + New category with rename, formatter-style delete dialog, chipBand bridge
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:7788';
let fails = 0;
const ok = (m) => console.log('ok    ' + m);
const bad = (m) => { console.log('FAIL  ' + m); fails++; };
const assert = (cond, m) => (cond ? ok(m) : bad(m));

const j = (b) => JSON.parse(b);
const get = async (p, opts) => fetch(base + p, { redirect: 'manual', ...opts });
const textOf = async (p) => (await get(p)).text();

// 1. manifest
const man = j(await textOf('/manifest.json'));
/* Task 567: the manifest pin is DURABLE — it compares against the VERSION constant in src/index.js. */
assert(man.version === (readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1], `manifest.version = ${man.version} (must equal the src/index.js VERSION constant)`);

// 2. /chip/ policy
const chipRes = await get('/chip/');
const chipHtml = await chipRes.text();
const h = chipRes.headers;
assert(chipRes.status === 200, `/chip/ → ${chipRes.status}`);
assert(h.get('x-frame-options') === 'SAMEORIGIN', `XFO = ${h.get('x-frame-options')}`);
const csp = h.get('content-security-policy') || '';
assert(csp.includes("frame-ancestors 'self'"), 'CSP: frame-ancestors self');
assert(/script-src 'self' 'sha256-[^']+'/.test(csp), 'CSP: script-src self + boot-derived inline hash');
assert(csp.includes("style-src 'self' 'unsafe-inline'"), 'CSP: style-src self unsafe-inline');
assert(csp.includes("img-src 'self' data: https:"), 'CSP: img-src self data https');
assert(csp.includes("connect-src 'self' https:"), 'CSP: connect-src self https (gist/import/borrow)');
assert(csp.includes("font-src 'self' data: https://fonts.gstatic.com"), 'CSP: font-src self data + gstatic (Task 520 font parity)');
assert(csp.includes("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"), 'CSP: style-src carries the Google-Fonts stylesheet origin (Task 520 font parity)');
assert(!/connect-src[^;]*fonts\.googleapis/.test(csp) && !/script-src[^;]*fonts\.googleapis/.test(csp), 'CSP: the font origins NEVER leak into connect-src/script-src (Task 520 boundary)');
assert(!h.get('speculation-rules') || (() => { try { const r = JSON.parse(h.get('speculation-rules')); return JSON.stringify(r.prerender?.[0]?.urls || []).includes('regex.html'); } catch { return false; } })(), 'chip / Speculation-Rules header prerenders the regex sibling (Task 520 switch speed)');
assert(csp.includes("object-src 'none'") && csp.includes("base-uri 'self'"), 'CSP: object-src none + base-uri self');
assert(h.get('cross-origin-opener-policy') === 'same-origin-allow-popups', `COOP = ${h.get('cross-origin-opener-policy')}`);
assert(h.get('cross-origin-embedder-policy') === 'credentialless', `COEP = ${h.get('cross-origin-embedder-policy')}`);
assert(h.get('cross-origin-resource-policy') === 'same-origin', `CORP = ${h.get('cross-origin-resource-policy')}`);

// 3. credits hidden + Task 512 renames
assert(!/<footer id="credits"/.test(chipHtml) && !/credit-list|borrow-credit/.test(chipHtml), 'no credits footer / credit lists in the served HTML (Task 538: credit sections removed)');
const nav = /<nav class="sub"[^>]*>[\s\S]*?<\/nav>/.exec(chipHtml)?.[0] || '';
assert(!/href="#credits"/.test(nav), 'sub-nav has no Credits link');
assert(/<b>STREAM BADGE<\/b>/.test(chipHtml), 'brand renamed to STREAM BADGE (Task 512)');
assert(!/formatter\.html/.test(chipHtml), 'chip tool switcher has NO Formatter link (Task 512)');
assert(!/href="[^"]*github\.com\/aljaz-h\/chip"/.test(chipHtml), 'no upstream GitHub links in chip chrome (og:image metadata stays upstream)');
assert(/style\.css\?v=53/.test(chipHtml) && /catalog\.js\?v=53/.test(chipHtml), 'chip asset tags: style.css/catalog.js ride the current page family (the family moves together)');
assert(/app\.js\?v=53/.test(chipHtml), 'app.js tag rides the current page family');
assert(/embed-bridge\.js\?v=53/.test(chipHtml), 'embed-bridge.js rides the current page family (the family tag moves together)');
assert(/fonts\.googleapis\.com\/css2/.test(chipHtml), 'chip/index.html loads the dashboard\'s Google-Fonts stylesheet (Task 520 UI parity)');
assert(/data-v="53"/.test(chipHtml), 'chip data-v rides the current coherence era');
assert(/embed-bridge\.js\?v=53/.test(chipHtml), 'chip embed-bridge.js wired in index.html (Task 513 height/theme/anchor channel + Task 514 chipBand + Task 516 theme forwards + Task 520 motion latch/head-font + family tag)');

// 3b. Task 514: real section tabs, no .here label, editor+preview inside the Badges tab
{
  const sub = /<nav class="sub tabs"[^>]*>[\s\S]*?<\/nav>/.exec(chipHtml)?.[0] || '';
  assert(sub.includes('data-tab="start"') && sub.includes('data-tab="style"') && sub.includes('data-tab="badges"') && sub.includes('data-tab="export"'), 'index.html sub-nav is the Start/Style/Badges/Export TAB bar (Task 514)');
  assert(!/<span class="here"/.test(chipHtml), 'no .here "Badges" label beside the Start option (Task 514)');
  assert(!/<aside class="side"/.test(chipHtml), 'no sidebar aside on the Badges page (single-column tabs layout, Task 514)');
  const badgesIdx = chipHtml.indexOf('<section id="badges"'), editorIdx = chipHtml.indexOf('<section id="editor"'), previewIdx = chipHtml.indexOf('<section id="preview"'), exportIdx = chipHtml.indexOf('<section id="export"');
  // Task 529: the inline editor section is GONE — ✎ and + ADD open the Xperience modal box
  // (app.js openBadgeEditor); the Badges tab flows badges → preview → export.
  assert(badgesIdx > -1 && editorIdx === -1 && badgesIdx < previewIdx && previewIdx < exportIdx, 'document order: badges → preview (the inline editor section is GONE — Task 529 modal box) → export');
  assert(!chipHtml.includes('id="editor-body"') && /<section id="preview" class="sec" role="tabpanel" hidden>/.test(chipHtml), 'the preview section carries the tab-controlled hidden attribute (Task 533 coherence guard; Task 537 adds role=tabpanel) and no editor-body remains');
  assert(chipHtml.includes('+ New category') && !chipHtml.includes('+ New catalogue') && !chipHtml.includes('+ New custom badge'), '"+ New category" replaced "+ New catalogue" (Task 538 owner rename)');
  assert(/<main class="wrap one">/.test(chipHtml), 'Badges page wrap carries the single-column modifier (Task 514)');
}

// 3c. Task 518: the Reset lives at the TOP of the 03 Badges tab — in the heading row
//     (.badges-head: title left, Reset right), directly ABOVE the All on/All off row
//     (owner's circled area); badges-only scope rides the tooltip; the Task-517 end-of-tab
//     .end-reset block is GONE; the bar is still the four equal segments
{
  const sub = /<nav class="sub tabs"[^>]*>[\s\S]*?<\/nav>/.exec(chipHtml)?.[0] || '';
  assert(!sub.includes('btn-reset-pack') && !sub.includes('\u21ba Reset'), 'the top tab row carries NO reset control \u2014 four equal segments only (Task 517/518)');
  assert(sub.includes('data-tab="start"') && sub.includes('data-tab="style"') && sub.includes('data-tab="badges"') && sub.includes('data-tab="export"'), 'the tab bar is Start/Style/Badges/Export (Task 517)');
  const badgesSec = /<section id="badges"[\s\S]*?<\/section>/.exec(chipHtml)?.[0] || '';
  assert(badgesSec.includes('class="badges-head"') && badgesSec.includes('id="btn-reset-pack"') && badgesSec.includes('\u21ba Reset badges'), 'the \u21ba Reset lives in the .badges-head heading row (Task 518)');
  const headIdx = badgesSec.indexOf('class="badges-head"');
  const resetIdx = badgesSec.indexOf('id="btn-reset-pack"');
  const allIdx = badgesSec.indexOf('id="btn-all"'), noneIdx = badgesSec.indexOf('id="btn-none"');
  assert(headIdx > -1 && resetIdx > headIdx && headIdx < allIdx && resetIdx < allIdx && resetIdx < noneIdx, 'the Reset sits ABOVE the All on/All off row \u2014 the circled area (Task 518)');
  assert(badgesSec.includes('badges-head">\n        <h2>'), 'the heading row pairs the 03 Badges title with the Reset (Task 518)');
  assert(badgesSec.includes('your style, titles and export settings are not touched'), 'the badges-only scope note rides the Reset tooltip (Task 518)');
  assert(!badgesSec.includes('end-reset') && !chipHtml.includes('class="end-reset"'), 'the Task-517 end-of-tab Reset block is GONE (Task 518)');
}

// 3d. Task 516: share link gone, ✕ delete law, regex page = same tab system
{
  assert(!chipHtml.includes('btn-share') && !chipHtml.includes('Copy share link'), "the Start tab's 'Copy share link' option is gone (Task 516) — Save/Load setup stay");
  assert(chipHtml.includes('id="btn-save"') && chipHtml.includes('id="setup-file"'), 'Save setup + Load setup untouched (Task 516)');
  // Task 561 re-aim: the Remember CHECKBOX is gone (remembering is automatic on Save/publish);
  // the remembered-STATUS line and the Forget control remain.
  assert(!chipHtml.includes('Remember on my account') && !chipHtml.includes('id="gist-remember"') && chipHtml.includes('id="gist-remembered"') && chipHtml.includes('id="btn-forget"'), 'the token remember is automatic now (no checkbox) with the remembered-status line + Forget token (Task 561)');
  const rx = await (await get('/chip/regex.html')).text();
  // Task 517 law judges RENDERED content — HTML comments (documentation) are stripped first
  const rxB = rx.replace(/<!--[\s\S]*?-->/g, '');
  assert(/<nav class="sub tabs" role="tablist" aria-label="Regex sections">/.test(rx), 'the regex page uses the SAME .sub.tabs tab system (Task 516)');
  assert(!/<span class="here"/.test(rx), "the 'Regex' text before the Preset tab is gone (Task 516)");
  assert(rx.includes('data-tab="rx-start"') && rx.includes('data-tab="rx-build"') && rx.includes('data-tab="rx-pattern"') && rx.includes('data-tab="rx-credits"'), 'regex tabs: Presets/Build/Pattern/Limits (Task 534 four-tab law)');
  assert(!rx.includes('data-tab="rx-how"') && !rx.includes('id="rx-how"') && rx.includes('id="rx-credits"'), "the 'Use it' TAB is retired (merged into Pattern below Checks); Limits section stays (Task 534)");
  assert(rxB.includes('Use it in Nuvio') && /id="rx-pattern"[\s\S]*Use it in Nuvio[\s\S]*<\/section>/.test(rxB), 'the Use-it steps live INSIDE the Pattern section (Task 534 merge)');
  assert(rxB.includes('<aside class="side"') && rxB.includes('rx-summary') && rxB.includes('rx-streams'), 'the Tester aside is present on the regex page (Task 534: JS shows it only on Presets/Build)');
  assert(rx.includes('formatter.css'), 'the regex page keeps formatter.css (Task 543: .pgrid/.issues/.plain are THIS page\'s styles)');
  const rxDom = rx.replace(/<!--[\s\S]*?-->/g, '');
  assert(!rxDom.includes('formatter-engine.js') && !rxDom.includes('formatter-data.js'), 'the chip formatter engine + data tags are GONE (Task 543 owner removal)');
  assert(rx.includes('regex.js?v=27') && rx.includes('regex.css?v=19'), 'regex page tags jumped FORWARD (regex.js v=26 — Task 543 engine-free build, regex.css stays v=19)');
  assert(rx.includes('data-v="53"'), 'regex.html rides the same page family data-v (Task 543 coherence guard)');
  assert(!rx.includes('rx-share'), "the regex page's 'Copy share link' option is gone too (Task 516)");
}

// 3e. Task 521: the TOOLS BOX on both chip pages + the tool-switch forward in the bridge
{
  const rxHtml2 = await (await get('/chip/regex.html')).text();
  const startSec = /<section id="start"[\s\S]*?<\/section>/.exec(chipHtml)?.[0] || '';
  assert(startSec.includes('class="box tools-box"') && startSec.includes('tools-grid'), 'the Start tab carries the boxed .tools-box container (Task 521)');
  for (const id of ['btn-import-toggle', 'btn-save', 'setup-file', 'btn-reset']) {
    const inBox = startSec.indexOf(`id="${id}"`) > startSec.indexOf('tools-grid');
    assert(inBox, `the Start-tab tool #${id} lives INSIDE the tools box (Task 521)`);
  }
  assert(startSec.includes('Import a pack') && startSec.includes('Save setup') && startSec.includes('Load setup') && startSec.includes('Reset everything'), 'all four tools present in the box (Task 521)');
  const rxStart = /<section id="rx-start"[\s\S]*?<\/section>/.exec(rxHtml2)?.[0] || '';
  assert(rxStart.includes('box tools-box') && rxStart.includes('rx-tool-copy') && rxStart.includes('rx-tool-clear') && rxStart.includes('rx-tool-addprof') && rxStart.includes('rx-tool-delprof'), 'the regex Presets tab carries the matching Tools box (Task 521)');
  const bridge = await (await get('/chip/embed-bridge.js?v=53')).text();
  assert(bridge.includes('phoenix-badge-tool'), 'embed-bridge forwards the tool switch to the parent (Task 521 instant badge↔regex)');
  const appText529 = await (await get('/chip/app.js?v=53')).text();
  assert(appText529.includes('openBadgeEditor') && appText529.includes('Editing: ') && appText529.includes('Show logo image') && !appText529.includes('Matched looks'), 'app.js v=40 carries the editor box per Task 535/541 (openBadgeEditor + Editing title + the no/off Logo switch; LOOKS retired)');
  assert(appText529.includes('dlgOpener') && appText529.includes('band.top + Math.max(8, (band.height - dh) / 2)'), 'the confirm dialog carries the centered-band placement law (Task 554 — every dialog dead-center, anchor retired)');
}

// 4. assets: regex deps stay, formatter page GONE
for (const a of ['chip/style.css', 'chip/app.js', 'chip/catalog.js', 'chip/regex.html', 'chip/formatter.css', 'chip/favicon.svg', 'chip/CREDITS.md', 'chip/embed-bridge.js']) {
  const r = await get('/' + a);
  assert(r.status === 200, `/${a} → ${r.status}`);
}
{
  const r = await get('/chip/formatter.html');
  assert(r.status === 404, `/chip/formatter.html → ${r.status} (Task 512: formatter option removed)`);
  const r2 = await get('/chip/formatter.js');
  assert(r2.status === 404, `/chip/formatter.js → ${r2.status} (Task 512)`);
}

// 5. artwork 200 + image/png + cache law
for (const a of ['chip/badges/pill/r-4k.png', 'chip/badges/ash-round/a-aac.png', 'chip/badges/underline/r-8k.png']) {
  const r = await get('/' + a);
  assert(r.status === 200 && (r.headers.get('content-type') || '').includes('image/png'), `/${a} → ${r.status} ${r.headers.get('content-type')}`);
  assert((r.headers.get('cache-control') || '').includes('immutable'), `/${a} cache-control immutable (Task 512 law)`);
}
{
  const r = await get('/chip/app.js?v=27');
  assert(r.status === 200 && (r.headers.get('cache-control') || '').includes('immutable'), `/chip/app.js?v=27 → ${r.status} immutable (versioned-asset law)`);
  const rb = await get('/chip/embed-bridge.js?v=53');
  assert(rb.status === 200 && (rb.headers.get('cache-control') || '').includes('immutable'), `/chip/embed-bridge.js?v=53 → ${rb.status} immutable (versioned-asset law)`);
  const bridgeText = await rb.text();
  assert(bridgeText.includes('phoenix-badge-height') && bridgeText.includes('phoenix-badge-anchor'), 'embed-bridge.js carries the height + anchor channels (Task 513)');
  assert(bridgeText.includes('chipBand'), 'embed-bridge.js exposes the visible-band helper chipBand() (Task 514 dialog/toast positioning)');
  const appText = await r.text();
  for (const m of ['confirmDelete', 'chipBand', 'newBadgeIn', 'newCatalogue', '+ ADD', 'Rename category', 'will be removed from your badge pack. This cannot be undone.', '.sub.tabs button', "'phoenix-badge-anchor'"])
    assert(appText.includes(m), `chip app.js carries Task-514 marker: ${JSON.stringify(m.length > 40 ? m.slice(0, 40) + '…' : m)}`);
  assert(!appText.includes('Tap the red button again'), 'the invisible two-tap toast wording is gone (Task 514 formatter-style dialog)');
  for (const m of ['phoenix-badge-state', 'parentPack', 'confirmDialog', "'Reset badges?'", 'Badges reset to defaults. Styles and other tabs kept.', 'btn-reset-pack', '__phoenixBadges'])
    assert(appText.includes(m), `chip app.js carries Task-515 marker: ${JSON.stringify(m.length > 40 ? m.slice(0, 40) + '…' : m)}`);
  // Task 516: the swipe-to-delete category law, the ✕ delete mark, the scoped reset and the
  // hashed server-side token remember
  for (const m of ['attachSwipe', 'delGroup', 'deletedGroups', 'grp-del', 'sq-del', 'phoenix-badge-token', 'gist-remembered', 'chipZoom'])
    assert(appText.includes(m), `chip app.js carries Task-516 marker: ${m}`);
  assert(!appText.includes('\U0001F5D1'), 'the dustbin delete icon is gone (Task 516 \u2715 law)');
  assert(!appText.includes("lsSet('chip:token'"), 'no plaintext token localStorage write survives (Task 516 hashed-server law)');
  assert(!appText.includes('encodeSetup'), 'the share-link encoder is gone (Task 516: only Save/Load setup remain)');
  // Task 519: the tune/polish/optimize batch — coalescing, flush-before-read, URI cache, guards
  for (const m of ['liveRaf', 'flushLive', 'catRaf', 'scheduleCatalog', 'svgUri', 'dUriCache', 'dlgOpener', 'reCache.size > 400', 'artCache.size > 400', 'Keep at least one category', 'a stale row (deleted mid-render) must never splice at -1'])
    assert(appText.includes(m), `chip app.js carries Task-519 marker: ${m}`);
  assert(!appText.includes('armConfirm'), 'the dead Task-514 armConfirm stub is REMOVED (Task 519 cleanup)');
  assert(!appText.includes('for (const b of order) if (!S.badges.includes(b)) S.badges.push(b);'), 'the dead importPack re-push loop is gone (Task 519 cleanup)');
  // Task 521: centered resets + the footer-toast law
  for (const m of ['toastFollow', 'placeToast', 'Reset everything?', "$('#btn-reset')", 'Everything reset to the default pack.'])
    assert(appText.includes(m), `chip app.js carries Task-521 marker: ${m}`);
  assert(!appText.includes("confirm('Reset all badges"), 'the Start-tab native confirm() is GONE (Task 521 centered dialog law)');
  assert(!appText.includes("if (!confirm('Reset"), 'no native confirm reset survives (Task 521)');
  const cssRes = await get('/chip/style.css?v=27');
  const cssText = await cssRes.text();
  for (const m of ['.dlg-backdrop', '.dlg.abs', '.btn.danger', '.btn.add-badge', '.grp-rename', '.wrap.one', '.sub button.on'])
    assert(cssText.includes(m), `chip style.css carries Task-514 rule: ${m}`);
  for (const m of ['.top .sub.tabs{width:100%', '.top .sub.tabs button[data-tab]{flex:1 1 0'])
    assert(cssText.includes(m), `chip style.css carries the Task-515 toolbar law: ${m}`);
  assert(!cssText.includes('pack-reset'), 'the old tab-row .pack-reset rule is GONE (Task 517)');
  assert(!cssText.includes('.end-reset'), 'the Task-517 end-of-tab Reset rules are GONE (Task 518)');
  for (const m of ['.badges-head{', '.badges-head h2{', '.badges-head .btn{'])
    assert(cssText.includes(m), `chip style.css carries the Task-518 heading-row Reset rule: ${m}`);
  // Task 516: the themes engine + the slide-to-delete card
  for (const m of ['--boxR:0px', 'html[data-look] body{zoom:calc(var(--chipFs,100)*1%)}', 'data-look-surf="glass"', 'data-look-surf="liquid"', 'data-look-glow="on"', 'chipBreathe', '.grp-del{', '.grp-inner{position:relative;z-index:1;background:var(--panel);transition:transform .18s ease;touch-action:pan-y}'])
    assert(cssText.includes(m), `chip style.css carries the Task-516 themes/swipe law: ${m.slice(0, 60)}`);
  assert(!/html\[data-look\] \.badge/.test(cssText), 'the theme radius never touches the badge artwork (Task 516 outer-box-only law)');
  for (const m of ['.main .sec.anim-done{animation:none!important}', 'html[data-look] h2{font-family:var(--chipHead,var(--sans))}'])
    assert(cssText.includes(m), `chip style.css carries the Task-520 speed/parity rule: ${m}`);
  // Task 521: the tools-box presentation law
  for (const m of ['.tools-grid{', '.tools-box>.hint{'])
    assert(cssText.includes(m), `chip style.css carries the Task-521 tools-box rule: ${m}`);
  // Task 517: the tweaked remembered-token fingerprint wording
  assert(appText.includes('Token remembered on your account') && appText.includes("' (\u00b7\u00b7\u00b7\u00b7' + res.fp + ')'"), 'the remembered line leads with the token state + GitHub-style fingerprint (Task 517; Task 537 adds the missing space)');
  assert(!appText.includes('token \u00b7\u00b7\u00b7\u00b7'), 'the old doubled-word fingerprint wording is gone (Task 517)');
  const r2 = await get('/chip/');
  const cc2 = r2.headers.get('cache-control') || '';
  assert(!cc2.includes('immutable') && (!cc2.includes('max-age') || cc2.includes('max-age=0')), `/chip/ HTML revalidation-only (Cache-Control: ${cc2 || 'none'})`);
  const rRx = await get('/chip/regex.html');
  const rxHtml = await rRx.text();
  assert(/embed-bridge\.js\?v=53/.test(rxHtml), 'regex.html carries the embed bridge too (Task 513/514/515/516/518/520/521 tags; family-wide tag)');
  assert(/fonts\.googleapis\.com\/css2/.test(rxHtml), 'regex.html loads the dashboard fonts too (Task 520 parity)');
  assert(rRx.headers.get('speculation-rules') && rRx.headers.get('speculation-rules').includes('/chip/'), 'regex.html / Speculation-Rules header prerenders the badges sibling (Task 520 switch speed)');
}

// 6. sub-pages carry the chip policy
for (const p of ['/chip/regex.html']) {
  const r = await get(p);
  const c = r.headers.get('content-security-policy') || '';
  assert(r.status === 200 && c.includes("script-src 'self' 'sha256-") && c.includes("connect-src 'self' https:") && c.includes('style-src') && c.includes('fonts.googleapis'), `${p} → ${r.status} chip policy (fonts allowed in style/font-src only, Task 520)`);
  assert(!/connect-src[^;]*fonts/.test(c) && !/script-src[^;]*fonts/.test(c), 'sub-page: font origins never reach connect-src/script-src');
}

// 7. dashboard surface
const cfgRes = await get('/configure');
const cfgHtml = await cfgRes.text();
const ch = cfgRes.headers;
assert(cfgRes.status === 200, `/configure → ${cfgRes.status}`);
assert(ch.get('x-frame-options') === 'SAMEORIGIN', `dashboard XFO = ${ch.get('x-frame-options')}`);
const dcsp = ch.get('content-security-policy') || '';
assert(dcsp.includes('fonts.googleapis.com') && !dcsp.includes("connect-src 'self' https:,") , 'dashboard CSP: unchanged shape (fonts allowlist, no chip connect-src)');
const m = /configure\.js\?v=([0-9a-f]+)/.exec(cfgHtml);
assert(m, `configure.html carries content-derived buster: ${m ? m[1] : 'MISSING'}`);
const jsRes = await get(`/public/configure.js?v=${m ? m[1] : 'x'}`);
const js = await jsRes.text();
assert(jsRes.status === 200, `/public/configure.js?v=${m?.[1]} → ${jsRes.status}`);
assert((jsRes.headers.get('cache-control') || '').includes('immutable'), `configure.js cache-control immutable with v= (${jsRes.headers.get('cache-control')})`);
const markers = [
  'id: "streambadges"', 'label: "Stream Badge"', 'Stream Badge', 'BadgeIcon', 'badges-embed-host', 'badges-embed-box',
  'badgesMounted', 'badgesSrcRef', '/chip/?v=547', 'phoenix-badge-height', 'phoenix-badge-anchor', 'phoenix-badge-state', 'window.__phoenixBadges', 'commitBadgePack',
  // Task 521: two persistent tool pages + the tool-flip channel + the resolution tiers
  'regexSrcRef', '/chip/regex.html?v=547', 'phoenix-badge-tool', 'badgeTool', 'res_unknown', 'res_576', 'res_240', 'res_144', 'rank: "unknown"',
  // Task 516: the hashed token remember + the topbar flush + the theme bridge
  'phoenix-badge-token', '/api/account/gist-token', 'topbar-flush', '"--boxR", tok("--lk-radius")', 'dataset.lookSurf',
  'activeTab === "streambadges"', 'title: "Stream Badge editor"',
  // Task 522: the per-source caps drawer search + the fast keep-mounted open
  'RESOLUTION_TAG_TOKENS', 'tagDeny', 'Search providers in per-source caps', 'quality-drawer-search',
  'quality-drawer-hint', 'quality-drawer-empty', 'QUALITY_DRAWER_FIRST_CHUNK', 'QUALITY_DRAWER_RAMP_CHUNK',
  'Clear per-source caps search',
  // Task 523: the instant-echo drawer search (uncontrolled input + debounced applied query)
  'scheduleSearch', 'applySearch', 'searchTimer',
  // Task 524: the Overview rename + the rebuilt formatter-engine bundle tag
  '"Resolutions"', '"4K → UNKNOWN"', 'formatter-engine.js?v=11',
  'setBadgesMounted(true)', 'key: `pane-',
];
const missingMarkers = markers.filter((k) => !js.includes(k));
assert(!missingMarkers.length, `deployed configure.js Stream Badge markers ${markers.length - missingMarkers.length}/${markers.length}` + (missingMarkers.length ? ` — missing: ${missingMarkers.join(', ')}` : ''));
assert(!js.includes('/chip/?v=520') && !js.includes('/chip/?v=519') && !js.includes('/chip/?v=518') && !js.includes('/chip/?v=517') && !js.includes('/chip/?v=516') && !js.includes('/chip/?v=515') && !js.includes('/chip/?v=514') && !js.includes('/chip/?v=512') && !js.includes('/chip/?v=511'), 'old ?v=520/?v=519/?v=518/?v=517/?v=516/?v=515/?v=514/?v=512/?v=511 iframe src gone');
assert(!/href: "\/chip\/", target: "_blank"/.test(js), 'no Open-full-page external link to /chip/ (Task 512)');
assert(!/h2", null, "Stream Badges"/.test(js), 'no "Stream Badges" pane header remains (renamed)');
assert(!/h\("p", \{ style: \{ whiteSpace: "nowrap" \} \}, "Design a Nuvio Fusion badge pack/.test(js), 'pane hero (h2 + Design-a-Nuvio-Fusion line) fully removed (Task 513)');
assert(/activeTab === "streambadges" \? \{ flex: "0 0 auto", padding: 0 \}/.test(js), 'streambadges pane carries zero padding (no dead strip above the embed, Task 513)');
// Task 524: the six legacy inline whiteSpace:nowrap tab-head descriptions are GONE —
// the Task-417b CSS wrap law (wrap + 60ch cap) now governs them (owner: the details
// text words are going outside the right side on sources/formatter/account).
assert(!/h\("p", \{ style: \{ whiteSpace: "nowrap" \} \}, "(?:Select providers|Drop streams|Pick a preset|Grouping and timeout|Live provider|Signed in as|New configurations)/.test(js), 'the six tab-head description nowraps are gone (Task 524 — descriptions wrap inside the card)');
assert(!js.includes('formatter-engine.js?v=9'), 'old formatter-engine v=9 pin gone (Task 524 rebuilt bundle rides base.js remastered chain)');
assert(/"4K → 360p"/.test(js) === false, 'old Overview hint 4K → 360p gone (Task 524: the ladder bottoms at UNKNOWN)');

// 8. vendor pin gate untouched + manifest headers inert
const manRes = await get('/manifest.json');
assert(!manRes.headers.get('content-security-policy'), 'manifest keeps header-inert contract (no CSP)');

// 9. Task 513: badges embed box is CONTENT-SIZED (no viewport constants, no max-height)
{
  const cssMatch = /configure\.css\?v=([0-9a-f]+)/.exec(cfgHtml);
  const cssRes = await get(`/public/configure.css?v=${cssMatch ? cssMatch[1] : 'x'}`);
  const css = await cssRes.text();
  assert(cssRes.status === 200, `/public/configure.css → ${cssRes.status}`);
  const boxRule = /\.badges-embed-box \{[^}]*\}/.exec(css)?.[0] || '';
  assert(boxRule.includes('calc(100dvh - 80px)'), 'badges-embed-box carries the first-paint fallback (fit effect owns the final height)');
  assert(!boxRule.includes('max-height'), 'badges-embed-box max-height removed (content sizing is unclamped)');
  assert(!css.includes('height: calc(100dvh - 175px)') && !css.includes('height: calc(100dvh - 163px)'), 'Task-512 viewport constants gone (the black-blank-box class)');
  // Task 515: the formatter section's segmented rows WRAP into in-card toolbars
  // (the IMG_5481 out-of-box class — the nowrap edge-scroll forced the card wider
  // than the phone). Asserted inside the ≤720px block that owns the mobile shape.
  const mobileBlock = css.match(/@media \(max-width: 720px\) \{[\s\S]*$/)?.[0] || '';
  assert(/\.segmented \{\s*flex-wrap: wrap;/.test(mobileBlock), 'mobile .segmented wraps into in-card toolbar rows (Task 515)');
  assert(/\.segmented-btn \{\s*flex: 1 1 auto;/.test(mobileBlock), 'mobile .segmented-btn keeps natural width + fills its row (Task 515)');
  assert(!/\.segmented \{\s*overflow-x: auto;/.test(mobileBlock), 'the mobile edge-scroll .segmented rule is gone (Task 515)');
  // Task 516: the small gap above the Stream Badge/Badges/Regex options — the topbar
  // margin is zeroed ONLY while that pane is active
  assert(/\.topbar\.topbar-flush \{ margin-bottom: 0; \}/.test(css), 'configure.css carries the scoped .topbar.topbar-flush law (Task 516)');
  // Task 522: the per-source caps drawer is KEEP-MOUNTED and hides through [hidden]
  // (the class's display:grid would beat the UA rule) + the search-row/hint/empty
  // styles + the content-visibility smooth-scroll law
  assert(/\.quality-drawer\[hidden\] \{\s*display: none;/.test(css), 'configure.css carries the .quality-drawer[hidden] display:none law (Task 522 keep-mounted drawer)');
  assert(/\.quality-drawer-search \{/.test(css) && /\.quality-drawer-search input \{/.test(css), 'configure.css carries the drawer search-row styles (Task 522)');
  assert(/\.quality-drawer-hint \{/.test(css) && /\.quality-drawer-empty \{/.test(css), 'configure.css carries the drawer hint + empty-state styles (Task 522)');
  assert(/\.quality-drawer-section \{[^}]*content-visibility: auto;/.test(css) && /\.quality-drawer-section \{[^}]*contain-intrinsic-size: auto 240px;/.test(css), 'configure.css sections carry content-visibility + intrinsic-size (Task 522 smooth scroll)');
  // Task 520: the formatter Tracks fit law — the mobile grid clamps its min
  assert(/grid-template-columns: minmax\(0, 1fr\)/.test(mobileBlock), 'mobile .scenario-grid clamps to minmax(0,1fr) — the Tracks min-content blowout is fixed (Task 520, IMG_5504/5505)');
  assert(/\.lk-grid-4 \{ grid-template-columns: repeat\(auto-fill, minmax\(min\(100%, 150px\), 1fr\)\)/.test(css), 'lk-grid-4 mobile min fits the 390px card (Task 520 Themes overflow audit)');
}

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL SURFACE CHECKS GREEN');
process.exit(fails ? 1 : 0);
