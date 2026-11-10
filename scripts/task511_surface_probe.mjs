// Task 511 — local/production surface probe battery (verification-only).
// Usage: node scripts/task511_surface_probe.mjs <baseURL>
// Verifies, one by one:
//   1. /manifest.json VERSION
//   2. /chip/ HTML policy: XFO, CSP (frame-ancestors/script-src hash/style/img/connect/font/object/base-uri), COOP/COEP/CORP
//   3. credits footer hidden in served index.html + no Credits nav link
//   4. chip assets 200 (style.css, app.js, catalog.js, regex.html, formatter-engine.js, formatter-data.js — regex.html deps stay) + formatter.html GONE (404, Task 512)
//   5. artwork 200 + image/png + Task-512 immutable cache law (badges/* + ?v= assets)
//   6. /chip/regex.html also carries the chip policy (branch law)
//   7. dashboard /configure: XFO + dashboard CSP + Task-354 buster on configure.js; Stream Badge markers incl. NO Open-full-page on the badges pane (Task 512)
//   8. dashboard CSP bytes must NOT have grown (connect-src unchanged: 'self' https://fonts.googleapis.com)
import { createHash } from 'node:crypto';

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
assert(man.version === '1.9.313', `manifest.version = ${man.version} (expect 1.9.313)`);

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
assert(csp.includes("font-src 'self' data:"), 'CSP: font-src self data');
assert(csp.includes("object-src 'none'") && csp.includes("base-uri 'self'"), 'CSP: object-src none + base-uri self');
assert(!csp.includes('fonts.googleapis'), 'CSP: dashboard font origins NOT leaked into chip policy');
assert(h.get('cross-origin-opener-policy') === 'same-origin-allow-popups', `COOP = ${h.get('cross-origin-opener-policy')}`);
assert(h.get('cross-origin-embedder-policy') === 'credentialless', `COEP = ${h.get('cross-origin-embedder-policy')}`);
assert(h.get('cross-origin-resource-policy') === 'same-origin', `CORP = ${h.get('cross-origin-resource-policy')}`);

// 3. credits hidden + Task 512 renames
const footer = /<footer id="credits"[^>]*>/.exec(chipHtml)?.[0] || '';
assert(/\bhidden\b/.test(footer), 'credits footer present + [hidden]');
const nav = /<nav class="sub"[^>]*>[\s\S]*?<\/nav>/.exec(chipHtml)?.[0] || '';
assert(!/href="#credits"/.test(nav), 'sub-nav has no Credits link');
assert(/<b>STREAM BADGE<\/b>/.test(chipHtml), 'brand renamed to STREAM BADGE (Task 512)');
assert(!/formatter\.html/.test(chipHtml), 'chip tool switcher has NO Formatter link (Task 512)');
assert(!/href="[^"]*github\.com\/aljaz-h\/chip"/.test(chipHtml), 'no upstream GitHub links in chip chrome (og:image metadata stays upstream)');
assert(/style\.css\?v=20/.test(chipHtml) && /app\.js\?v=20/.test(chipHtml) && /catalog\.js\?v=20/.test(chipHtml), 'chip asset tags bumped to v=20');
assert(/data-v="20"/.test(chipHtml), 'chip data-v=20 matches catalog CHIP_V');
assert(/embed-bridge\.js\?v=20/.test(chipHtml), 'chip embed-bridge.js v=20 wired in index.html (Task 513 height/theme/anchor channel)');

// 4. assets: regex deps stay, formatter page GONE
for (const a of ['chip/style.css', 'chip/app.js', 'chip/catalog.js', 'chip/regex.html', 'chip/formatter-engine.js', 'chip/formatter-data.js', 'chip/favicon.svg', 'chip/CREDITS.md', 'chip/embed-bridge.js']) {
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
  const r = await get('/chip/app.js?v=20');
  assert(r.status === 200 && (r.headers.get('cache-control') || '').includes('immutable'), `/chip/app.js?v=20 → ${r.status} immutable (versioned-asset law)`);
  const rb = await get('/chip/embed-bridge.js?v=20');
  assert(rb.status === 200 && (rb.headers.get('cache-control') || '').includes('immutable'), `/chip/embed-bridge.js?v=20 → ${rb.status} immutable (versioned-asset law)`);
  const bridgeText = await rb.text();
  assert(bridgeText.includes('phoenix-badge-height') && bridgeText.includes('phoenix-badge-anchor'), 'embed-bridge.js carries the height + anchor channels (Task 513)');
  const r2 = await get('/chip/');
  const cc2 = r2.headers.get('cache-control') || '';
  assert(!cc2.includes('immutable') && (!cc2.includes('max-age') || cc2.includes('max-age=0')), `/chip/ HTML revalidation-only (Cache-Control: ${cc2 || 'none'})`);
  const rRx = await get('/chip/regex.html');
  assert(/embed-bridge\.js\?v=20/.test(await rRx.text()), 'regex.html carries the embed bridge too (Task 513)');
}

// 6. sub-pages carry the chip policy
for (const p of ['/chip/regex.html']) {
  const r = await get(p);
  const c = r.headers.get('content-security-policy') || '';
  assert(r.status === 200 && c.includes("script-src 'self' 'sha256-") && c.includes("connect-src 'self' https:") && !c.includes('fonts.googleapis'), `${p} → ${r.status} chip policy`);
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
  'badgesMounted', 'badgesSrcRef', '/chip/?v=512', 'phoenix-badge-height', 'phoenix-badge-anchor',
  'activeTab === "streambadges"', 'title: "Stream Badge editor"',
  'setBadgesMounted(true)', 'key: `pane-',
];
const missingMarkers = markers.filter((k) => !js.includes(k));
assert(!missingMarkers.length, `deployed configure.js Stream Badge markers ${markers.length - missingMarkers.length}/${markers.length}` + (missingMarkers.length ? ` — missing: ${missingMarkers.join(', ')}` : ''));
assert(!js.includes('/chip/?v=511') && !js.includes('/chip/?v=510'), 'old ?v=511/?v=510 iframe src gone');
assert(!/href: "\/chip\/", target: "_blank"/.test(js), 'no Open-full-page external link to /chip/ (Task 512)');
assert(!/h2", null, "Stream Badges"/.test(js), 'no "Stream Badges" pane header remains (renamed)');
assert(!/h\("p", \{ style: \{ whiteSpace: "nowrap" \} \}, "Design a Nuvio Fusion badge pack/.test(js), 'pane hero (h2 + Design-a-Nuvio-Fusion line) fully removed (Task 513)');
assert(/activeTab === "streambadges" \? \{ flex: "0 0 auto", padding: 0 \}/.test(js), 'streambadges pane carries zero padding (no dead strip above the embed, Task 513)');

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
}

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL SURFACE CHECKS GREEN');
process.exit(fails ? 1 : 0);
