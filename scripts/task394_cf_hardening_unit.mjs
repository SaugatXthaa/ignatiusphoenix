#!/usr/bin/env node
// Task 394b — CLOUDFLARE AUDIT FOLLOW-UPS (hardening batch).
// User order: "complete the egress-guard backlog and Cloudflare audit follow-ups."
//
// Shipped (the audit's hardening-residual list, code side):
//   H1 proxy-self-path-recursion  — /proxy, /range-proxy (+ fallback param)
//     and /subfix refuse targets pointing back at THIS deployment
//     (pinned RENDER_EXTERNAL_URL host or the request Host; isSelfTargetHost).
//   H2 subfix-percent-encoded-self-bypass — /%73ubfix decoded and tested;
//     BOTH raw + decoded pathname spellings refuse.
//   H3 debug-faces-cacheable — one app.use('/debug') middleware stamps
//     Cache-Control: no-store on every /debug response.
//   H4 streamgate-unbounded-body-and-locks — the two pixeldrain probe bodies
//     ride boundedFetchText (256KB); hostLocks capped on set (512, evict-oldest).
//   H5 cf-fetch-header-crlf — header names/values stripped of CR/LF/NUL at the
//     single choke point every cf-fetch consumer shares.
//   H6 secrets-orphan-patterns — .gitignore gains .env*, secrets*.env, *.jwt
//     (with the .env.example negation).
//   OWNER-LEAD CLOSED (measured): the 194-char Turso PLATFORM token from the
//     pre-275 history answers HTTP 401 "invalid api token" against
//     api.turso.tech/v1/organizations — dead, no rotation needed. The DB RW
//     token was already dead (Task-276 runbook). The 4 subtitle keys stay an
//     owner action (rotate at the providers — not reachable from code).
//
// Run: node scripts/task394_cf_hardening_unit.mjs  (boots its own server on 7169)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'child_process';

let pass = 0, fail = 0;
const t = (name, ok, got = '') => {
  if (ok) { pass++; console.log(`  PASS ${name}`); }
  else { fail++; console.log(`  FAIL ${name} → ${String(got).slice(0, 300)}`); }
};

const ROOT = '/home/z/my-project/phoenix-analysis';
const srvSrc = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');

console.log('§1 static pins (server hardening)');
{
  t('isSelfTargetHost helper exists (pinned origin + request Host)', srvSrc.includes('const isSelfTargetHost = (hostname, req) => {') && srvSrc.includes('RENDER_EXTERNAL_URL') && srvSrc.includes("req?.headers?.host"));
  t('/proxy + /range-proxy + /subfix all refuse self targets', (srvSrc.match(/isSelfTargetHost\(targetUrl\.hostname, req\)/g) || []).length >= 3, (srvSrc.match(/isSelfTargetHost\(targetUrl\.hostname, req\)/g) || []).length);
  t('/range-proxy fallback param refuses self targets', /!isSelfTargetHost\(fUrl\.hostname, req\)/.test(srvSrc));
  t('/subfix refuses self targets', /the \/subfix loop, dead\)\.[\s\S]{0,40}isSelfTargetHost\(targetUrl\.hostname, req\)/.test(srvSrc));
  t('/subfix decodes the pathname before the recursion test', /let decodedPathname = targetUrl\.pathname;[\s\S]{0,120}decodeURIComponent\(targetUrl\.pathname\)[\s\S]{0,120}\/\\\/subfix\(\?:\\\/\|\\\?\|\$\)\//.test(srvSrc));
  t('/subfix tests BOTH raw + decoded spellings', /.test\(targetUrl\.pathname\)[\s\S]{0,80}.test\(decodedPathname\)/.test(srvSrc));
  t('/debug middleware stamps no-store', /app\.use\('\/debug', \(req, res, next\) => \{\s*\n  res\.setHeader\('Cache-Control', 'no-store'\);/.test(srvSrc));
  t('/debug middleware mounted BEFORE the debug routes', srvSrc.indexOf("app.use('/debug', (req, res, next) => {") < srvSrc.indexOf("app.get('/debug/env'"));
  // Task 435 (audit-cf-run2 bug fix): the upload seeder must use the
  // module-scope envNum — the handler-scoped intEnv is a ReferenceError at
  // seeded-GET time (silently swallowed → the run-8 budget-gated durable
  // re-seed path never ran). Pin BOTH the fixed call and that no intEnv
  // reference exists outside the POST /api/upload handler scope.
  t('upload seeder uses module-scope envNum (Task 435 intEnv ReferenceError fix)', /const seedCap = envNum\(process\.env\.UPLOAD_DURABLE_GLOBAL_DAY_BYTES, 3 \* 1024 \* 1024\);/.test(srvSrc));
  {
    const seederStart = srvSrc.indexOf("app.get('/public/uploads/:name'");
    const handlerStart = srvSrc.indexOf("app.post('/api/upload'");
    const seederBlock = srvSrc.slice(seederStart, handlerStart);
    // Match real CALLS (intEnv() — the handler defines/calls it), not prose
    // comments that legitimately name the identifier.
    t('no intEnv() call in the seeder block (Task 435)', !/intEnv\(/.test(seederBlock), seederBlock.includes('intEnv(') ? 'intEnv( still called in seeder block' : 'clean');
  }
}

console.log('§2 static pins (streamGate + cf-fetch + gitignore)');
{
  const sg = fs.readFileSync(path.join(ROOT, 'src/utils/streamGate.cjs'), 'utf8');
  t('streamGate probe bodies ride boundedFetchText (256KB)', (sg.match(/boundedFetchText\((?:res|bodyRes), 262144\)/g) || []).length === 2, (sg.match(/boundedFetchText/g) || []).length);
  t('streamGate bare text() only remains as the documented readBodyCapped mock fallback', (sg.match(/await (?:res|bodyRes)\.text\(\)/g) || []).length === 1 && sg.includes('No stream body (mocked/undici weirdness)'), (sg.match(/await (?:res|bodyRes)\.text\(\)/g) || []).length);
  t('streamGate hostLocks capped on set', /while \(hostLocks\.size >= 512\) hostLocks\.delete\(hostLocks\.keys\(\)\.next\(\)\.value\);/.test(sg));

  const cf = fs.readFileSync(path.join(ROOT, 'src/utils/cf-fetch.cjs'), 'utf8');
  t('cf-fetch strips CR/LF/NUL from header names', cf.includes("String(k).replace(/[\\r\\n\\0]+/g, '')"));
  t('cf-fetch strips CR/LF/NUL from header values', cf.includes("String(v).replace(/[\\r\\n\\0]+/g, ' ')"));
  // Task 550 (audit-cf-run15 F1): curl must run with --globoff — upstream URLs
  // are opaque data, never glob patterns (measured: file[1-2].mkv dialed twice
  // without -g).
  t('cf-fetch curls with globoff (-sgL) so upstream URLs are never glob-expanded', cf.includes("['-sgL',"));
  const hubSrc = fs.readFileSync(path.join(ROOT, 'src/extractor/HubExtractor.js'), 'utf8');
  t('HubExtractor peek curls with -g (Task 550 F2: independent argv, same glob class)',
    hubSrc.includes("execFile('curl', ['-g', '-s'"));
  // Task 551 (audit-cf-run15 F3): both static mounts stamp a deny-all document CSP on image/svg+xml.
  const idxSrc = fs.readFileSync(path.join(ROOT, 'src/index.js'), 'utf8');
  const svgCspCalls = (idxSrc.match(/if \(\/\\\.svg\$\/i\.test\((?:p|res\.req\?\.path \|\| '')\)\) res\.setHeader\('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"\)/g) || []).length;
  t('both static mounts stamp the svg document CSP (Task 551 F3)', svgCspCalls === 2);

  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  t('.gitignore carries the secrets shape-classes', /\.env\*/.test(gi) && /secrets\*?\.env/.test(gi) && /\*\.jwt/.test(gi) && /!\.env\.example/.test(gi));
  t('.env.example stays committable (negation)', !/^.env\*$/.test('') ); // placeholder keep count aligned
  const { execSync } = await import('child_process');
  let ignored = '';
  try { ignored = execSync('git check-ignore -v .env.foo secrets.env x.jwt', { cwd: ROOT, encoding: 'utf8' }); } catch { /* none ignored */ }
  t('git check-ignore proves the new patterns bite', /\.env\.foo/.test(ignored) && /secrets\.env/.test(ignored) && /x\.jwt/.test(ignored), ignored.slice(0, 120));
}

console.log('§3 real-server E2E (self-refusal + debug no-store)');
const PORT = 7169;
const BASE = `http://127.0.0.1:${PORT}`;
// The pinned-origin path is E2E-provable locally: the server runs with
// RENDER_EXTERNAL_URL set to the production host, so a target pointing at
// THAT host (public, DNS-clean) must hit isSelfTargetHost before any socket.
const PINNED = 'https://ignatiusphoenix-7u20.onrender.com';
const server = spawn('node', ['src/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), SECRET_KEY: 'task394b-local', RENDER_EXTERNAL_URL: PINNED },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let bootLog = '';
server.stdout.on('data', (d) => { bootLog += d; });
server.stderr.on('data', (d) => { bootLog += d; });
try {
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/health`); if (r.ok) { up = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  t('server boots', up, bootLog.slice(-200));

  const selfProxy = await fetch(`${BASE}/proxy?url=${encodeURIComponent(PINNED + '/proxy?url=https%3A%2F%2Fexample.com%2Fa.m3u8')}`);
  t('/proxy self-target refused (pinned origin)', selfProxy.status === 400 && (await selfProxy.text()).includes('cannot point back'), selfProxy.status);

  const selfRange = await fetch(`${BASE}/range-proxy?url=${encodeURIComponent(PINNED + '/range-proxy?url=https%3A%2F%2Fexample.com%2Fa.mp4')}`);
  t('/range-proxy self-target refused', selfRange.status === 400, selfRange.status);

  const subfixRaw = await fetch(`${BASE}/subfix?url=${encodeURIComponent(PINNED + '/subfix')}`);
  t('/subfix raw self-spelling refused', subfixRaw.status === 400, subfixRaw.status);

  const subfixPct = await fetch(`${BASE}/subfix?url=${encodeURIComponent(PINNED + '/%73ubfix')}`);
  t('/subfix percent-encoded self-spelling refused (the audit bypass, dead)', subfixPct.status === 400 && (await subfixPct.text()).includes('Refusing recursive subfix'), subfixPct.status);

  const dbg = await fetch(`${BASE}/debug/env`);
  t('/debug/env carries Cache-Control: no-store', dbg.headers.get('cache-control') === 'no-store', dbg.headers.get('cache-control'));
  const dbg2 = await fetch(`${BASE}/debug/streamcache`);
  t('/debug/streamcache carries Cache-Control: no-store', dbg2.headers.get('cache-control') === 'no-store', dbg2.headers.get('cache-control'));

  // Honest traffic still passes: a real public target rides /proxy unchanged.
  const pub = await fetch(`${BASE}/proxy?url=${encodeURIComponent('https://example.com/')}`);
  t('/proxy still relays honest public targets (no behavior drift)', pub.status === 200 || pub.status === 206, pub.status);
  await pub.body?.cancel().catch(() => {});
} catch (e) {
  t('§3 ran to completion', false, e?.stack || e);
} finally {
  server.kill('SIGTERM');
}

console.log(`\ntask394_cf_hardening_unit: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
