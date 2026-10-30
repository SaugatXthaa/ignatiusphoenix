// task342_fixtures.mjs — run-12 documented residuals cleared (Task 342, v1.9.138)
// R-A: anisnatch curl fallback no longer fakes status 200 (real status via curl -w sentinel)
// R-B: PROBE_CONCURRENCY dead config removed (probes ride the RESOLVE_CONCURRENCY pool)
// Loopback-only; no external network; no target-controlled writes outside this process.
import { createRequire } from 'node:module';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(HERE);
const require_ = createRequire(import.meta.url);
const anisnatch = require_(join(REPO, 'src/nuvio/anisnatch.cjs'));
const { fetchWithReferer, curlRawWithStatus, curlStatusFromBuf, CURL_STATUS_MARK } = anisnatch._internals;

let pass = 0, fail = 0;
const check = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
};

// ── F1: curlStatusFromBuf unit vectors ────────────────────────────────────────
{
  console.log('F1 curlStatusFromBuf unit vectors');
  const mark = '\n' + CURL_STATUS_MARK;
  const mk = (body, code, eol = '\n') => Buffer.concat([body, Buffer.from(mark + code + eol)]);
  check('200 tail parses', curlStatusFromBuf(mk(Buffer.from('<html>ok</html>'), '200')) === 200);
  check('403 tail parses', curlStatusFromBuf(mk(Buffer.from('blocked'), '403')) === 403);
  check('000 (no response) parses to 0', curlStatusFromBuf(mk(Buffer.alloc(0), '000')) === 0);
  check('CRLF tail parses', curlStatusFromBuf(mk(Buffer.from('x'), '503', '\r\n')) === 503);
  check('missing sentinel → null (fail-closed)', curlStatusFromBuf(Buffer.from('plain body, no marker')) === null);
  check('sentinel without 3-digit tail → null', curlStatusFromBuf(Buffer.from('body' + mark + 'abc')) === null);
  // body-integrity: binary bytes incl. NULs + a mid-body sentinel-like string that is NOT at the end
  const binary = Buffer.concat([Buffer.from([0x00, 0x01, 0xff, 0x0a]), Buffer.from('x' + mark + '999' + 'trailing-noise'), Buffer.from([0xde, 0xad])]);
  const buf = mk(binary, '404');
  const st = curlStatusFromBuf(buf);
  check('binary body with embedded sentinel-lookalike: real tail wins', st === 404, 'status=' + st);
  const split = buf.slice(0, buf.lastIndexOf(Buffer.from(mark)));
  check('split body byte-identical to the original body', split.equals(binary), split.length + 'B');
}

// ── F2: curlRawWithStatus runtime vs loopback servers ─────────────────────────
async function loopback(status, body, { raw = false, rst = false } = {}) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (rst) { res.destroy(); return; }
      if (raw) { res.writeHead(status, { 'content-type': 'text/html' }); res.write(body); res.end(); return; }
      res.writeHead(status, { 'content-type': 'text/html' });
      res.end(body);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}
{
  console.log('F2 curlRawWithStatus runtime (loopback)');
  const html403 = '<html><body>Forbidden by CF</body></html>';
  const a = await loopback(403, html403);
  const r403 = await curlRawWithStatus(`http://127.0.0.1:${a.port}/x`, []);
  check('curl-fetched 403 reports REAL status 403 (was: fabricated 200)', r403.status === 403, 'status=' + r403.status);
  check('403 body byte-exact', r403.body.toString('utf8') === html403);
  a.srv.close();

  const b = await loopback(200, '<html>player page</html>');
  const r200 = await curlRawWithStatus(`http://127.0.0.1:${b.port}/y`, ['-X', 'GET', '-H', 'Referer: http://127.0.0.1/']);
  check('200 answer still honest (real status, body intact)', r200.status === 200 && r200.body.toString('utf8') === '<html>player page</html>');
  b.srv.close();

  const c = await loopback(500, 'boom');
  const r500 = await curlRawWithStatus(`http://127.0.0.1:${c.port}/z`, []);
  check('5xx answer reports 500 — caller gate (status>=400) now sees it', r500.status === 500, 'status=' + r500.status);
  c.srv.close();

  // connection reset mid-transfer: curl exits non-zero → curlRaw resolves partial
  // stdout (may or may not carry the sentinel) → either a real partial-code or
  // the fail-closed 0 — never a fabricated 200.
  const d = await loopback(200, 'partial', { rst: true });
  const rRst = await curlRawWithStatus(`http://127.0.0.1:${d.port}/rst`, []);
  check('mid-transfer reset never fabricates 200', rRst.status !== 200 || rRst.body.length === 0, 'status=' + rRst.status);
  d.srv.close();
}

// ── F3: got-unavailable end-to-end — fetchWithReferer rides curl and reports the REAL status ──
{
  console.log('F3 fetchWithReferer end-to-end with got-scraping unavailable (preload stub child)');
  const dir = mkdtempSync(join(tmpdir(), 't342-'));
  const stub = join(dir, 'stub-no-got.cjs');
  writeFileSync(stub, `
const M = require('module'); const orig = M._load;
M._load = function (request, parent, isMain) {
  // (1) got_scraping_helper.cjs loads got-scraping via dynamic import() (ESM —
  // not interceptable via Module._load), so model "got-scraping unavailable"
  // by faking the HELPER: loadGotScraping resolves null exactly like the
  // helper's own failed-import catch shape.
  if (request === './got_scraping_helper.cjs') {
    return { loadGotScraping: async () => null };
  }
  // (2) fetchWithReferer's Task-340 ENTRY policy refuses loopback names by
  // design (proven in task340 fixtures + re-verified by run-13) — it is NOT
  // the subject here. Fixture scope: pass the policy through untouched so the
  // CURL RUNG's status honesty is reachable against a real loopback server.
  if (request === '../utils/guardedProbe.cjs') {
    const real = orig.call(this, request, parent, isMain);
    return { ...real, assertPublicProbeHop: async (u) => u };
  }
  return orig.apply(this, arguments);
};
`);
  // child script: fresh module load (fresh _gs), gotFn() → null, curl rung guaranteed
  const child = join(dir, 'child.mjs');
  writeFileSync(child, `
import { createRequire } from 'node:module';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
const req = createRequire(${JSON.stringify(join(REPO, 'package.json'))});
const anisnatch = req(${JSON.stringify(join(REPO, 'src/nuvio/anisnatch.cjs'))});
const html403 = '<html>CF challenge page</html>';
const srv = http.createServer((q, s) => { s.writeHead(403, { 'content-type': 'text/html' }); s.end(html403); });
srv.listen(0, '127.0.0.1', async () => {
  const port = srv.address().port;
  const out = await anisnatch._internals.fetchWithReferer('http://127.0.0.1:' + port + '/video/x', null);
  console.log('RESULT ' + JSON.stringify({ status: out.status, bodyOk: out.body.toString('utf8') === html403 }));
  srv.close(); process.exit(0);
});
`);
  const run = spawnSync(process.execPath, ['--require', stub, child], { cwd: REPO, encoding: 'utf8', timeout: 60000 });
  const line = (run.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  let parsed = null; try { parsed = JSON.parse(line.slice(7)); } catch { }
  check('child ran with got stubbed out', !!parsed, (run.stderr || '').split('\n')[0] || line || 'no output');
  check('END-TO-END: got unavailable → curl rung returns REAL 403 (residual killed: was fabricated 200)', parsed && parsed.status === 403, parsed && ('status=' + parsed.status));
  check('END-TO-END: 403 body intact for the caller gate', parsed && parsed.bodyOk === true);
}

// ── F4: source-shape proofs ───────────────────────────────────────────────────
{
  console.log('F4 source-shape proofs');
  const src = require_('node:fs').readFileSync(join(REPO, 'src/nuvio/anisnatch.cjs'), 'utf8');
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'); // strip explanatory comments
  check('no fabricated-status return remains (code only)', !/return\s*\{\s*status:\s*200,/.test(code));
  check('PROBE_CONCURRENCY declaration removed (code only)', !/^const PROBE_CONCURRENCY/m.test(code));
  check('RESOLVE_CONCURRENCY still wired into the worker pool', /Promise\.all\(Array\.from\(\{ length: Math\.min\(RESOLVE_CONCURRENCY/.test(src));
  check('curl rung rides curlRawWithStatus', /return await curlRawWithStatus\(url, args\);/.test(src));
  check('-w sentinel wiring present', src.includes("'-w'") && src.includes('%{http_code}'));
  check('fail-closed path documented + present', src.includes('status: 0, body: Buffer.alloc(0)'));
  check('other curlRawText/postOnce rungs untouched (content-validated, no status fabrication)', (src.match(/curlRawText\(/g) || []).length >= 1 && src.includes('decryptResponse(buf, auth, session.marker)'));
  // export surface: additive only
  const before = ['decryptResponse', 'encryptPayload', 'subst', 'buildWireBody', 'parseSourceBlob', 'probeStream', 'decodeConfig'];
  const after = [...before, 'fetchWithReferer', 'curlRawWithStatus', 'curlStatusFromBuf', 'CURL_STATUS_MARK'];
  check('_internals export surface additive-only', after.every((k) => src.includes('_internals: { ')) && after.every((k) => new RegExp('_internals: \\{[^}]*\\b' + k + '\\b').test(src)));
}

console.log(`\ntask342 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
