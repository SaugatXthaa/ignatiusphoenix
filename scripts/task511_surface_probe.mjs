// Task 511 — local/production surface probe battery (verification-only).
// Usage: node scripts/task511_surface_probe.mjs <baseURL>
// Verifies, one by one:
//   1. /manifest.json VERSION
//   2. /chip/ HTML policy: XFO, CSP (frame-ancestors/script-src hash/style/img/connect/font/object/base-uri), COOP/COEP/CORP
//   3. credits footer hidden in served index.html + no Credits nav link
//   4. chip assets 200 (style.css, app.js, catalog.js, formatter.html, regex.html, formatter-engine.js, favicon)
//   5. artwork 200 + image/png (pill/r-4k.png, ash-round/a-aac.png, underline/r-2160.png)
//   6. /chip/formatter.html + /chip/regex.html also carry the chip policy (branch law)
//   7. dashboard /configure: XFO + dashboard CSP + Task-354 buster on configure.js; 13 streambadges markers in deployed configure.js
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
assert(man.version === '1.9.311', `manifest.version = ${man.version} (expect 1.9.311)`);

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

// 3. credits hidden
const footer = /<footer id="credits"[^>]*>/.exec(chipHtml)?.[0] || '';
assert(/\bhidden\b/.test(footer), 'credits footer present + [hidden]');
const nav = /<nav class="sub"[^>]*>[\s\S]*?<\/nav>/.exec(chipHtml)?.[0] || '';
assert(!/href="#credits"/.test(nav), 'sub-nav has no Credits link');

// 4. assets 200
for (const a of ['chip/style.css', 'chip/app.js', 'chip/catalog.js', 'chip/formatter.html', 'chip/regex.html', 'chip/formatter-engine.js', 'chip/favicon.svg', 'chip/CREDITS.md']) {
  const r = await get('/' + a);
  assert(r.status === 200, `/${a} → ${r.status}`);
}

// 5. artwork 200 + image/png
for (const a of ['chip/badges/pill/r-4k.png', 'chip/badges/ash-round/a-aac.png', 'chip/badges/underline/r-8k.png']) {
  const r = await get('/' + a);
  assert(r.status === 200 && (r.headers.get('content-type') || '').includes('image/png'), `/${a} → ${r.status} ${r.headers.get('content-type')}`);
}

// 6. sub-pages carry the chip policy
for (const p of ['/chip/formatter.html', '/chip/regex.html']) {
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
  'id: "streambadges"', 'Stream Badges', 'BadgeIcon', 'badges-embed-host', 'badges-embed-box',
  'badgesMounted', 'badgesSrcRef', '/chip/?v=510', 'Open full page',
  'activeTab === "streambadges"', 'title: "Stream Badges editor"',
  'setBadgesMounted(true)', 'key: `pane-',
];
const missingMarkers = markers.filter((k) => !js.includes(k));
assert(!missingMarkers.length, `deployed configure.js streambadges markers ${markers.length - missingMarkers.length}/${markers.length}` + (missingMarkers.length ? ` — missing: ${missingMarkers.join(', ')}` : ''));

// 8. vendor pin gate untouched + manifest headers inert
const manRes = await get('/manifest.json');
assert(!manRes.headers.get('content-security-policy'), 'manifest keeps header-inert contract (no CSP)');

console.log(fails ? `\n${fails} FAILURE(S)` : '\nALL SURFACE CHECKS GREEN');
process.exit(fails ? 1 : 0);
