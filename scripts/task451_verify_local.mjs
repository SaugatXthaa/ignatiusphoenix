// Task 451 local verification (run against a live server, default :7331).
// Verifies the security-header ship WITHOUT touching the server:
//   1. Header assertions on the configure surface (CSP without unsafe-inline,
//      HSTS 1y+preload, COOP/COEP/CORP, XFO).
//   2. Hash coverage: every inline <script> block and inline event-handler
//      body in the SERVED bytes must appear in the served CSP (this is the
//      exact class of breakage that would take down the configure UI).
//   3. Single-quoted handler scan (the boot derivation only quotes "..." —
//      a single-quoted handler would boot-uncovered and must fail loudly).
//   4. Doc-scope assertions: manifest.json keeps its Stremio contract (open
//      CORS, NO document-scoped headers), /status carries COEP for the
//      Task-285 iframe, security.txt serves on both RFC paths.
// Usage: node scripts/task451_verify_local.mjs [baseUrl]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = process.argv[2] || 'http://127.0.0.1:7331';
let pass = 0; let fail = 0;
function t(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const sha = (b) => createHash('sha256').update(b).digest('base64');

// ── 1. configure surface headers ────────────────────────────────────────────
console.log('— / (configure surface) —');
const r1 = await fetch(`${BASE}/`);
const html1 = await r1.text();
const csp1 = r1.headers.get('content-security-policy') || '';
t('status 200', r1.status === 200, String(r1.status));
t('CSP present', !!csp1);
t('script-src has NO unsafe-inline', !/script-src[^;]*'unsafe-inline'/.test(csp1));
t('CSP has NO unsafe-eval', !csp1.includes("'unsafe-eval'"));
t('script-src is hash-pinned', /script-src[^;]*'sha256-/.test(csp1));
t('HSTS max-age=31536000; includeSubDomains; preload',
  r1.headers.get('strict-transport-security') === 'max-age=31536000; includeSubDomains; preload',
  String(r1.headers.get('strict-transport-security')));
t('COOP same-origin-allow-popups', r1.headers.get('cross-origin-opener-policy') === 'same-origin-allow-popups');
t('COEP credentialless', r1.headers.get('cross-origin-embedder-policy') === 'credentialless');
t('CORP same-origin', r1.headers.get('cross-origin-resource-policy') === 'same-origin');
t('XFO SAMEORIGIN kept', r1.headers.get('x-frame-options') === 'SAMEORIGIN');
t('nosniff kept', r1.headers.get('x-content-type-options') === 'nosniff');
t('og: meta served', html1.includes('og:title') && html1.includes('og:image'));
t('twitter: meta served', html1.includes('twitter:card'));

// ── 2+3. served-bytes hash coverage on every hardened surface ───────────────
for (const path of ['/', '/configure', '/upload', '/stremio/localverify/configure', '/public/configure.html', '/public/upload.html']) {
  const r = await fetch(`${BASE}${path}`);
  const html = await r.text();
  const csp = r.headers.get('content-security-policy') || '';
  const hashes = [...csp.matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]);
  const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter((m) => !/\bsrc\s*=/i.test(m[1]) && m[2].trim());
  const attrs = [...html.matchAll(/\son[a-z]+\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).filter((s) => s.trim());
  const sq = [...html.matchAll(/\son[a-z]+\s*=\s*'([^']*)'/gi)].map((m) => m[1]).filter((s) => s.trim());
  const missingB = blocks.filter((m) => !hashes.includes(sha(m[2]))).length;
  const missingA = attrs.filter((s) => !hashes.includes(sha(s))).length;
  console.log(`— ${path} —`);
  t('status 200', r.status === 200, String(r.status));
  t('CSP present on hardened surface', !!csp);
  t(`all ${blocks.length} served inline-block(s) hash-covered`, missingB === 0, `${missingB} uncovered`);
  t(`all ${attrs.length} served handler body(s) hash-covered`, missingA === 0, `${missingA} uncovered`);
  t('no single-quoted handlers (boot regex gap)', sq.length === 0, sq.join(' | ').slice(0, 80));
  t('COOP/COEP/CORP stamped', r.headers.get('cross-origin-opener-policy') === 'same-origin-allow-popups'
    && r.headers.get('cross-origin-embedder-policy') === 'credentialless'
    && r.headers.get('cross-origin-resource-policy') === 'same-origin');
}

// /status: its own CSP (frame-ancestors) + COEP for the Task-285 same-origin iframe
console.log('— /status —');
const rs = await fetch(`${BASE}/status`);
t('status 200', rs.status === 200, String(rs.status));
t('COEP credentialless (iframe-compat)', rs.headers.get('cross-origin-embedder-policy') === 'credentialless');
t('frame-ancestors kept', (rs.headers.get('content-security-policy') || '').includes("frame-ancestors 'self'"));
t('renders (has <script)', (await rs.text()).includes('<script'));

// ── 4. Stremio client contract untouched ────────────────────────────────────
console.log('— /manifest.json (client contract) —');
const rm = await fetch(`${BASE}/manifest.json`);
t('status 200', rm.status === 200, String(rm.status));
t('NO CSP (inert for apps)', !rm.headers.get('content-security-policy'));
t('NO COOP/COEP/CORP (contract untouched)', !rm.headers.get('cross-origin-opener-policy')
  && !rm.headers.get('cross-origin-embedder-policy') && !rm.headers.get('cross-origin-resource-policy'));
t('CORS * kept', rm.headers.get('access-control-allow-origin') === '*');
t('HSTS still global', (rm.headers.get('strict-transport-security') || '').includes('31536000'));
let man = {}; try { man = await rm.json(); } catch { /* reported below */ }
/* Task 567: the manifest pin is DURABLE — it compares /manifest.json against the VERSION
   constant in src/index.js instead of a hard-coded number that every task bump staled. */
t('manifest version matches the VERSION constant in src/index.js',
  man.version === ((readFileSync(new URL('../src/index.js', import.meta.url), 'utf8').match(/const VERSION = '([^']+)'/) || [])[1]), String(man.version));

console.log('— security.txt —');
for (const p of ['/security.txt', '/.well-known/security.txt']) {
  const r = await fetch(`${BASE}${p}`);
  const body = await r.text();
  t(`${p} 200 text/plain`, r.status === 200 && (r.headers.get('content-type') || '').includes('text/plain'),
    `${r.status} ${r.headers.get('content-type')}`);
  t(`${p} RFC 9116 fields`, body.includes('Contact:') && body.includes('Expires: 2027-11-01') && body.includes('Canonical:'));
}

console.log(`\nRESULT: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
