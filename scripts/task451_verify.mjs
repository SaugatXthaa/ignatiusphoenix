// Task 451 verification — proves the security headers WITHOUT breaking anything.
// Boot the server on :7331 first (PORT=7331 node src/index.js).
// Zero secrets involved. Assertions:
//   1. Every inline <script> block + inline handler in the SERVED HTML is covered
//      by a sha256 hash in the served CSP script-src (and 'unsafe-inline' is gone).
//   2. HSTS 1y + preload; COOP/COEP/CORP present on HTML docs only.
//   3. manifest.json keeps CORS * and carries NO doc-scoped headers (contract intact).
//   4. /status carries COEP (iframe compatibility), /upload carries the doc headers.
//   5. security.txt at both spellings, RFC 9116 fields, text/plain.
//   6. Config sync round-trip: save → load → update → load (main UUID + configVersion).
import { createHash } from 'node:crypto';

const BASE = 'http://localhost:7331';
let pass = 0, fail = 0;
const t = (name, ok, extra = '') => {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
};

function inlineBlocks(html) {
  const out = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]) || !m[2].trim()) continue;
    out.push(m[2]);
  }
  return out;
}
function inlineHandlers(html) {
  const out = [];
  for (const m of html.matchAll(/\son[a-z]+\s*=\s*"([^"]*)"/gi)) {
    if (!m[1].trim()) continue;
    out.push(m[1]);
  }
  return out;
}
const sha256b64 = (s) => createHash('sha256').update(s).digest('base64');

const get = async (path, opts = {}) => await fetch(BASE + path, { redirect: 'manual', ...opts });
const getHeaders = async (path) => (await get(path)).headers;

console.log('── 1. Configure page CSP covers every served inline script/handler ──');
const pageRes = await get('/');
const pageHtml = await pageRes.text();
t('GET / is 200', pageRes.status === 200, `status=${pageRes.status}`);
const csp = pageRes.headers.get('content-security-policy') || '';
t('script-src has NO unsafe-inline', !/script-src[^;]*'unsafe-inline'/.test(csp), csp);
t('style-src keeps unsafe-inline (React inline styles)', /style-src[^;]*'unsafe-inline'/.test(csp));
t('CSP keeps frame-ancestors self + XFO SAMEORIGIN unchanged', csp.includes("frame-ancestors 'self'") && pageRes.headers.get('x-frame-options') === 'SAMEORIGIN');
let missing = 0;
for (const b of inlineBlocks(pageHtml)) {
  const h = sha256b64(b);
  if (!csp.includes(`'sha256-${h}'`)) { missing++; console.log(`    uncovered block: sha256-${h.slice(0, 16)}… (${b.slice(0, 60).replace(/\n/g, ' ')}…)`); }
}
t('all served inline script blocks covered by CSP hashes', missing === 0, `${missing} uncovered`);
let missingH = 0;
for (const hAttr of inlineHandlers(pageHtml)) {
  const h = sha256b64(hAttr);
  if (!csp.includes(`'sha256-${h}'`)) { missingH++; console.log(`    uncovered handler: ${hAttr.slice(0, 50)}`); }
}
t('all inline event handlers covered (unsafe-hashes)', missingH === 0, `${missingH} uncovered`);
t('external assets unchanged (module script + vendored React still self)', pageHtml.includes('/public/configure.js?v=') && pageHtml.includes('/public/vendor/react.mjs'));

console.log('── 2. Transport + isolation headers ──');
t('HSTS max-age=31536000; includeSubDomains; preload',
  (pageRes.headers.get('strict-transport-security') || '') === 'max-age=31536000; includeSubDomains; preload',
  pageRes.headers.get('strict-transport-security') || 'missing');
t('COOP same-origin-allow-popups on /', (pageRes.headers.get('cross-origin-opener-policy') || '') === 'same-origin-allow-popups');
t('COEP credentialless on /', (pageRes.headers.get('cross-origin-embedder-policy') || '') === 'credentialless');
t('CORP same-origin on /', (pageRes.headers.get('cross-origin-resource-policy') || '') === 'same-origin');
t('NO Permissions-Policy (owner cut — addon uses none)', pageRes.headers.get('permissions-policy') === null);

console.log('── 3. Manifest / API contract untouched ──');
const mh = await getHeaders('/manifest.json');
t('manifest 200 CORS * (Stremio contract)', mh.get('access-control-allow-origin') === '*');
t('manifest carries NO CSP', mh.get('content-security-policy') === null);
t('manifest carries NO COOP/COEP/CORP', !mh.get('cross-origin-opener-policy') && !mh.get('cross-origin-embedder-policy') && !mh.get('cross-origin-resource-policy'));
const mv = await (await get('/manifest.json')).json();
t('manifest version 1.9.241', mv.version === '1.9.241', mv.version);

console.log('── 4. /status (iframe child) + /upload ──');
const sh = (await get('/status'));
t('/status 200 + COEP credentialless (iframe child compat)',
  sh.status === 200 && (sh.headers.get('cross-origin-embedder-policy') || '') === 'credentialless');
t('/status keeps frame-ancestors CSP', (sh.headers.get('content-security-policy') || '').includes("frame-ancestors 'self'"));
const stHtml = await sh.text();
let stMissing = 0;
for (const b of inlineBlocks(stHtml)) if (!csp.includes(`'sha256-${sha256b64(b)}'`)) stMissing++;
const stCsp = sh.headers.get('content-security-policy') || '';
const stStatic = await get('/public/status.html');
const stStaticCsp = stStatic.headers.get('content-security-policy') || '';
let stStaticMissing = 0;
for (const b of inlineBlocks(stHtml)) if (!stStaticCsp.includes(`'sha256-${sha256b64(b)}'`)) stStaticMissing++;
t('status.html inline module covered on both serving paths', stMissing === 0 && stStaticMissing === 0, `mainCsp=${stMissing} staticCsp=${stStaticMissing} staticHasFullCsp=${stStaticCsp.includes('script-src')}`);
const uh = await get('/upload');
const uHtml = await uh.text();
let uMissing = 0;
for (const b of inlineBlocks(uHtml)) if (!csp.includes(`'sha256-${sha256b64(b)}'`)) uMissing++;
t('/upload 200 + inline block covered', uh.status === 200 && uMissing === 0, `status=${uh.status} missing=${uMissing}`);
t('/upload carries COOP/COEP/CORP', uh.headers.get('cross-origin-opener-policy') === 'same-origin-allow-popups' && uh.headers.get('cross-origin-embedder-policy') === 'credentialless' && uh.headers.get('cross-origin-resource-policy') === 'same-origin');

console.log('── 5. security.txt (RFC 9116) ──');
for (const p of ['/.well-known/security.txt', '/security.txt']) {
  const r = await get(p);
  const body = await r.text();
  t(`${p} 200 text/plain`, r.status === 200 && (r.headers.get('content-type') || '').includes('text/plain'));
  t(`${p} has Contact/Expires/Canonical/Preferred-Languages`,
    body.includes('Contact: https://github.com/SaugatXthaa/ignatiusphoenix') &&
    body.includes('Expires: 2027-11-01T00:00:00.000Z') &&
    body.includes('Canonical: https://ignatiusphoenix-7u20.onrender.com/.well-known/security.txt') &&
    body.includes('Preferred-Languages: en'));
}

console.log('── 6. Config sync round-trip (main UUID + configVersion) ──');
const smConfig = { smoke: 'task451', sources: { enabled: ['nova'] }, libraryTemplates: { title: '{title}' } };
const save1 = await (await get('/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ config: smConfig, password: 'task451-smoke-pass' }),
})).json();
t('save #1 succeeds + returns userUUID', !!save1.userUUID, JSON.stringify(save1).slice(0, 120));
const uuid = save1.userUUID;
const load1 = await (await get('/api/config/load/' + uuid, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ password: 'task451-smoke-pass' }),
})).json();
t('load #1 returns the saved config', load1?.config?.smoke === 'task451' && load1?.config?.sources?.enabled?.[0] === 'nova', JSON.stringify(load1?.config || load1).slice(0, 160));
const v1 = Number(load1?.config?.configVersion) || 0;
t('configVersion present after save #1', v1 > 0);
const smConfig2 = { ...smConfig, sources: { enabled: ['nova', 'gotaku'] } };
const save2 = await (await get('/api/config/save', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ config: smConfig2, password: 'task451-smoke-pass', userUUID: uuid }),
})).json();
t('save #2 (verified re-save path) succeeds', !save2.error, JSON.stringify(save2).slice(0, 120));
const load2 = await (await get('/api/config/load/' + uuid, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: BASE },
  body: JSON.stringify({ password: 'task451-smoke-pass' }),
})).json();
const v2 = Number(load2?.config?.configVersion) || 0;
t('update propagates + configVersion advanced', load2?.config?.sources?.enabled?.join(',') === 'nova,gotaku' && v2 > v1, `v1=${v1} v2=${v2}`);

console.log('── 7. Vendored React pin intact ──');
const react = await get('/public/vendor/react.mjs');
t('react.mjs serves 200 (integrity pin pass-through)', react.status === 200, `status=${react.status}`);

console.log(`\n${pass}/${pass + fail} assertions passed${fail ? ` — ${fail} FAILED` : ' — ALL GREEN'}`);
process.exit(fail ? 1 : 0);
