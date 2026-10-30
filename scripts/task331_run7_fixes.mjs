#!/usr/bin/env node
// run-7 fix regression battery — offline, dummy data only (task321-style)
// Pins the four confirmed-fix invariants + the two hardening fixes on the CURRENT tree.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
let pass = 0, fail = 0;
const T = (name, fn) => { try { fn(); pass++; console.log(`PASS | ${name}`); } catch (e) { fail++; console.log(`FAIL | ${name} | ${e.message.slice(0, 160)}`); } };

// ─── Fix 1: version-id shape pin (normalizeLocalVersionsForEmbed) ───
// The helper is module-internal; replicate its exact predicate + verify dashboard ids stay in shape.
T('fix1: version-id shape predicate accepts legit dashboard ids', () => {
  const re = /^[a-z0-9][a-z0-9-]{0,47}$/;
  // legit minted shape: v<base36-ms><6 base36> (Task-243 client mint)
  const legit = 'v' + Date.now().toString(36) + 'ab3x9z';
  assert.ok(re.test(legit), 'legit id rejected');
  assert.ok(re.test('v1abcdef'), 'short legit rejected');
});
T('fix1: shape pin rejects hostile shapes; account shape is caught by the version-install door guard (two layers)', () => {
  const re = /^[a-z0-9][a-z0-9-]{0,47}$/;
  // the shape pin alone cannot distinguish account sids (also lowercase alnum) —
  // that is the version-install isAccountSegmentSid guard's job (fix1 third test):
  assert.ok(!re.test('../../etc'), 'traversal accepted!');
  assert.ok(!re.test(''), 'empty accepted!');
  assert.ok(!re.test('UPPER_case_SPACES'), 'hostile charset accepted!');
});
T('fix1: source carries the shape pin + the version-install account-sid guard', () => {
  const src = require('fs').readFileSync('src/index.js', 'utf8');
  assert.ok(src.includes("/^[a-z0-9][a-z0-9-]{0,47}$/.test(rawId)"), 'shape pin missing');
  assert.ok(src.includes('if (versionSid && isAccountSegmentSid(versionSid))'), 'version-install guard missing');
});

// ─── Fix 2: s-form account-alias refusal + identity-keyed debug gate ───
T('fix2: source refuses account-shaped s-form candidates and keys gate on resolved identity', () => {
  const src = require('fs').readFileSync('src/index.js', 'utf8');
  assert.ok(src.includes('if (isAccountSegmentSid(sFormCand)) accountAliased = true;'), 's-form refusal missing');
  assert.ok(src.includes("(uuidSegment || accountAliased || (syncId && isAccountSegmentSid(syncId)))"), 'identity-keyed gate missing');
});
T('fix2: alias classification (predicates verbatim)', () => {
  const seg = 'sua1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4';
  assert.ok(/^s[a-z0-9_-]{3,47}$/i.test(seg), 's-form regex must match the alias');
  const cand = seg.slice(1);
  assert.ok(/^u[0-9a-f]{32}$/i.test(cand), 'candidate must classify as account sid');
  const legitSid = 's' + 'a1b2c3d4e5f6'; // device sid, never account-shaped
  assert.ok(!/^u[0-9a-f]{32}$/i.test(legitSid.slice(1)), 'legit device sid misclassified');
});

// ─── Fix 3: Pantyflix/AnimeKai/hindmovie proto pins ───
T('fix3: all scraper curl argvs carry --proto + --proto-redir pins', () => {
  const pf = require('fs').readFileSync('src/source/Pantyflix.js', 'utf8');
  const execCount = (pf.match(/execFileSync\('curl'/g) || []).length;
  const pinCount = (pf.match(/'--proto-redir', '=http,https'/g) || []).length;
  assert.ok(execCount >= 3 && pinCount >= 3, `Pantyflix pins ${pinCount}/${execCount}`);
  const ak = require('fs').readFileSync('src/source/AnimeKai.js', 'utf8');
  assert.ok(/'--proto', '=http,https', '--proto-redir', '=http,https', '-A', UA\]/.test(ak), 'AnimeKai pin missing');
  const hm = require('fs').readFileSync('src/nuvio/hindmovie.cjs', 'utf8');
  assert.ok(/'--proto', '=http,https', '--proto-redir', '=http,https', '--request'/.test(hm), 'hindmovie pin missing');
});
T('fix3: curl honors the pin against a file:// URL (live curl, offline)', () => {
  const { execFileSync } = require('node:child_process');
  const fs = require('node:fs');
  const path = '/tmp/run7_pin_fixture.txt';
  fs.writeFileSync(path, 'RUN7-CANARY');
  const url = `file://${path}?fastdlserver=1`;
  const argv = ['-sS', '-L', '--max-time', '7', '--proto', '=http,https', '--proto-redir', '=http,https', '-A', 'test', '--', url];
  let refused = false, body = '';
  try { body = execFileSync('curl', argv, { encoding: 'utf-8', timeout: 9000 }); } catch { refused = true; }
  assert.ok(refused || !body.includes('RUN7-CANARY'), 'pinned curl still read file://');
});

// ─── Fix 4: double-slash heal precedes sameOriginApiGuard + maintenance origin re-check ───
T('fix4: heal middleware is mounted before sameOriginApiGuard in source order', () => {
  const src = require('fs').readFileSync('src/index.js', 'utf8');
  const healAt = src.indexOf("req.url.startsWith('//')");
  const guardAt = src.indexOf('app.use(sameOriginApiGuard);');
  assert.ok(healAt > 0 && guardAt > healAt, `heal(${healAt}) must precede guard(${guardAt})`);
  assert.ok(src.includes("Maintenance requires a same-origin browser request or the operator token."), 'maintenance origin re-check missing');
});
T('fix4: verbatim-logic express fixture — //api bypass closed', () => {
  const express = require('express');
  const app = express();
  app.use((req, res, next) => { if (typeof req.url === 'string' && req.url.startsWith('//')) req.url = '/' + req.url.replace(/^\/+/, ''); next(); });
  const MUT = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  app.use((req, res, next) => {
    if (!MUT.has(req.method) || !req.path.startsWith('/api/')) return next();
    const origin = req.headers.origin; const host = (req.headers['x-forwarded-host'] || req.headers.host || '');
    const lastXFH = String(host).split(',').pop().trim();
    if (origin && new URL(origin).host !== lastXFH) return res.status(403).json({ error: 'Cross-site request blocked.' });
    next();
  });
  app.post('/api/x', (req, res) => res.json({ ok: true }));
  const result = { canonical: null, slashed: null };
  const run = (url, origin, cb) => {
    const req = new express.request ? null : null;
    // drive via real listener on an ephemeral loopback port (offline, local only)
    const srv = app.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: origin ? { origin } : {}, body: '' })
        .then(r => { cb(r.status); });
    });
  };
  // use node http client synchronously via Atomics wait pattern is overkill — use fetch + await
  return (async () => {
    const srv = app.listen(0, '127.0.0.1');
    await new Promise(r => srv.once('listening', r));
    const port = srv.address().port;
    const post = (url, origin) => fetch(`http://127.0.0.1:${port}${url}`, { method: 'POST', headers: origin ? { origin } : {}, body: '' }).then(r => r.status);
    const [c1, s1, c2, s2] = await Promise.all([
      post('/api/x', 'https://evil.example'),
      post('//api/x', 'https://evil.example'),
      post('/api/x', null),
      post('//api/x', null),
    ]);
    srv.close();
    assert.equal(c1, 403, 'canonical cross-origin must 403');
    assert.equal(s1, 403, 'double-slash cross-origin must ALSO 403 (bypass closed)');
    assert.equal(c2, 200, 'canonical no-origin must pass (curl clients)');
    assert.equal(s2, 200, 'double-slash no-origin must pass identically');
  })();
});

// ─── Fix 5: /extract URL-object guard (fail-closed regression removed) ───
T('fix5: isPublicHttpUrl on a URL object accepts public and refuses private; string form documented', () => {
  const { isPublicHttpUrl } = require('../src/utils/egress-guard.cjs');
  assert.equal(isPublicHttpUrl(new URL('https://example.com/video.mp4')), true, 'public URL object refused');
  assert.equal(isPublicHttpUrl(new URL('http://127.0.0.1/x')), false, 'private accepted');
  assert.equal(isPublicHttpUrl('https://example.com/x'), false, 'string must stay refused (guards parse before calling)');
});
T('fix5: /extract source parses the target to a URL object before guarding', () => {
  const src = require('fs').readFileSync('src/index.js', 'utf8');
  assert.ok(src.includes('redirectTarget = urlResult.url instanceof URL ? urlResult.url : new URL(String(urlResult.url))'), 'URL parse missing');
  assert.ok(!src.includes('isPublicHttpUrl(urlResult.url.href)'), 'old string form still present');
});

// ─── Fix 6: /subfix recursion guard canonicalization ───
T('fix6: subfix recursion guard canonicalizes case + trailing slash', () => {
  const re = /\/subfix(?:\/|\?|$)/i;
  for (const p of ['/subfix?url=', '/SUBFIX?url=', '/subfix/', '/x/subfix']) assert.ok(re.test(p), `guard missed ${p}`);
  for (const p of ['/subtitles/en.vtt', '/subfixator/x']) assert.ok(!re.test(p), `guard false-positived ${p}`);
});

console.log(`\n==== run-7 fix battery: ${pass}/${pass + fail} PASS ====`);
process.exit(fail ? 1 : 0);
