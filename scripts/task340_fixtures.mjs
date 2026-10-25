// Task 340 (run-12 fix sweep) — offline verification fixtures.
// Proves the eight confirmed-finding fixes at the smallest effective level,
// in the REPORT.md fix-queue priority order:
//   Q① anisnatch guardedProbe adoption pattern (+ wrapper validateCard rung)
//   Q② hub_extractor per-hop walk + guardedProbeFetch + AJAX DNS
//   Q③ anisnatch inflate bounds (tail cap + maxOutputLength 8MB + bounded reads)
//   Q④ hub_extractor recursion depth cap + visited-set
//   Q⑤ hub_extractor AJAX unknown-family fail-closed null
//   Q⑥ boundedProbeText on the AJAX/plain rungs
//   Q⑦ anchored googleusercontent host pins at the AJAX parse + master dispatch
// No external network: loopback refusals, hand-built payloads, source probes.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

// CJS interop: _internals-style exports are invisible to ESM import() —
// require the CJS modules directly for behavior fixtures.
const req = createRequire(import.meta.url);

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const asrc = readFileSync(new URL('../src/nuvio/anisnatch.cjs', import.meta.url), 'utf8');
const wsrc = readFileSync(new URL('../src/source/AniSnatch.js', import.meta.url), 'utf8');
const hesrc = readFileSync(new URL('../src/nuvio/hub_extractor.cjs', import.meta.url), 'utf8');

// ─── Q① anisnatch guardedProbe adoption ──────────────────────────────────────
await t('Q① anisnatch: guarded walk helper + per-hop policy + adoption checks wired (source)', async () => {
  assert.match(asrc, /require\('\.\.\/utils\/guardedProbe\.cjs'\)/, 'guard imported');
  assert.match(asrc, /async function guardedGsFetch\(gs, url, opts = \{\}\)/, 'ONE shared guarded walk');
  assert.match(asrc, /followRedirect: false, \/\/ the walk above owns redirect policy/, 'got rungs: walk owns redirects');
  assert.match(asrc, /assertPublicProbeHop\(current\)/, 'per-hop name+DNS before each dial');
  assert.match(asrc, /assertPublicProbeEntry\(iframe\)/, 'iframe adoption checked pre-dial');
  assert.match(asrc, /assertPublicProbeUrl\(url\);/, 'blob src/srcs adoption checked (prefix-only check superseded)');
  assert.match(asrc, /assertPublicProbeUrl\(x\.file\)/, 'subtitle files policy-checked (were ZERO checks)');
  assert.match(asrc, /const ANISNATCH_MAX_HOPS = 10/, 'walk budget = got old default');
});

await t('Q① probeStream: private probe URL → dead verdict FAST, zero sockets (the 3x-dial fixture class)', async () => {
  const { _internals } = req('../src/nuvio/anisnatch.cjs');
  const t0 = performance.now();
  const v = await _internals.probeStream('http://169.254.169.254/latest/meta-data/', '', false);
  const ms = performance.now() - t0;
  assert.equal(v.ok, false, 'refused probe never ships');
  assert.ok(ms < 3000, `refusal pre-dial fast (${ms.toFixed(0)}ms)`);
  const v2 = await _internals.probeStream('http://127.0.0.1:9/x.m3u8', '', true);
  assert.equal(v2.ok, false, 'loopback refused too');
});

await t('Q① fetchWithReferer + postOnce ride the guarded walk (source): terminal EGRESS_PRIVATE', async () => {
  // fetchWithReferer: entry policy + EGRESS_PRIVATE terminality (curl rung must not dial a refused URL)
  assert.match(asrc, /try \{ await assertPublicProbeHop\(url\); \}/, 'fetchWithReferer entry policy pre-transport');
  assert.match(asrc, /policy refusal is terminal — curl rung must not dial it either/, 'refusal terminality on the player rung');
  // postOnce: guarded walk on the encrypted POST (307/308 keep method+body)
  assert.match(asrc, /const res = await guardedGsFetch\(gs, url, \{\n        method: 'POST', body, headers,/, 'API POST rides the walk');
  assert.match(asrc, /policy refusal is terminal — never retry the refused URL/, 'refused POST never retried on curl');
});

await t('Q① wrapper AniSnatch.js validateCard: ship-probe rides guardedProbeFetch (6th rung closed)', async () => {
  assert.match(wsrc, /const \{ guardedProbeFetch \} = require_\('\.\.\/utils\/guardedProbe\.cjs'\)/, 'guard imported via createRequire');
  assert.match(wsrc, /await guardedProbeFetch\(streamUrl, \{/, 'ship-probe on the full chain (entry+DNS+dispatcher+final-hop)');
  assert.match(wsrc, /Task 340 \(security audit run-12 ①\): this ship-probe is the 6th/, 'wiring documented at the rung');
});

// ─── Q③ anisnatch inflate bounds ─────────────────────────────────────────────
await t('Q③ decryptResponse: honest payload roundtrips through the bounded inflators', async () => {
  const { _internals } = req('../src/nuvio/anisnatch.cjs');
  const marker = Buffer.from([1, 2, 3, 4]);
  const auth = 'ab';
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ success: true, data: [1, 2, 3] })));
  const tail = Buffer.from(gz.map((b, i) => b ^ auth.charCodeAt(i % 2)));
  const out = _internals.decryptResponse(Buffer.concat([Buffer.alloc(16, 0x89), marker, tail]), auth, marker);
  assert.ok(out && out.success === true, 'decrypt path unchanged for honest payloads');
});

await t('Q③ decryptResponse: 16MB inflate bomb REFUSED at maxOutputLength (fast, honest __error)', async () => {
  const { _internals } = req('../src/nuvio/anisnatch.cjs');
  const marker = Buffer.from([1, 2, 3, 4]);
  const auth = 'ab';
  const bombGz = zlib.gzipSync(Buffer.alloc(16 * 1024 * 1024, 0x30)); // ~16KB compressed — the run-12 bomb shape
  const tail = Buffer.from(bombGz.map((b, i) => b ^ auth.charCodeAt(i % 2)));
  const t0 = performance.now();
  const out = _internals.decryptResponse(Buffer.concat([Buffer.alloc(8), marker, tail]), auth, marker);
  const ms = performance.now() - t0;
  assert.match(out?.__error || '', /inflate output exceeds cap/, 'ERR_BUFFER_TOO_LARGE → honest refusal');
  assert.ok(ms < 200, `refusal fast (${ms.toFixed(0)}ms; run-12 measured 18.7ms block pre-fix)`);
});

await t('Q③ decryptResponse: oversized tail refused BEFORE the XOR copy (marker position attacker-choosable)', async () => {
  const { _internals } = req('../src/nuvio/anisnatch.cjs');
  const marker = Buffer.from([1, 2, 3, 4]);
  const out = _internals.decryptResponse(Buffer.concat([marker, Buffer.alloc(9 * 1024 * 1024, 0x41)]), 'ab', marker);
  assert.match(out?.__error || '', /tail .* exceeds cap/, 'tail cap fires first');
});

await t('Q③ bounded reads: curl maxBuffer 16MB + postOnce cap + API_TAIL/API_INFLATE constants (source)', async () => {
  assert.match(asrc, /maxBuffer: 16 \* 1024 \* 1024/, 'curlRaw maxBuffer 64MB → 16MB');
  assert.match(asrc, /if \(buf && buf\.length > API_TAIL_CAP\) \{/, 'got rung post-hoc cap');
  assert.match(asrc, /if \(buf\.length > API_TAIL_CAP\) return \{ __transport: 'fail', __error: 'response exceeds cap' \};/, 'curl rung cap');
  assert.match(asrc, /const API_TAIL_CAP = 8 \* 1024 \* 1024;/, 'tail cap constant');
  assert.match(asrc, /zlib\.gunzipSync\(xored, \{ maxOutputLength: API_INFLATE_CAP \}\)/, 'gunzip bounded');
  assert.match(asrc, /zlib\.inflateSync\(xored, \{ maxOutputLength: API_INFLATE_CAP \}\)/, 'inflate bounded');
});

// ─── Q② hub_extractor per-hop walk ──────────────────────────────────────────
await t('Q② hub_extractor: manual guarded walks on all flagged rungs (source)', async () => {
  assert.match(hesrc, /require\("\.\.\/utils\/guardedProbe\.cjs"\)/, 'guard imported');
  assert.match(hesrc, /var MAX_HOPS = 10/, 'walk budget 10');
  // fetchViaCurl: NO -L; per-hop policy; -D - header dump; jar created once
  const fvc = hesrc.slice(hesrc.indexOf('function fetchViaCurl'), hesrc.indexOf('function fetchViaPlainFetch'));
  assert.ok(!/-L["']/.test(fvc), 'fetchViaCurl walk has NO -L');
  assert.match(fvc, /guardedProbe\.assertPublicProbeHop\(current\)/, 'per-hop name+DNS');
  assert.match(fvc, /"-D", "-",/, 'headers dumped for per-hop Location parse');
  assert.match(fvc, /egressPrivateErr\("redirect budget exhausted"\)/, 'walk budget enforced');
  // followRedirectChainInner: both rungs walk manually
  assert.match(hesrc, /var headWalk = function \(current, hop\) \{/, 'HEAD chain = manual walk');
  assert.match(hesrc, /var fetchWalk = function \(current, hop\) \{/, 'plain-fetch fallback = guarded walk');
  assert.match(hesrc, /signal: AbortSignal\.timeout\(20000\),\n      \}\);\n    \}\)\.then\(function \(res\) \{/, 'fallback hop timeout');
  // _postViaFetch: guardedProbeFetch (was ZERO egress steps)
  assert.match(hesrc, /return guardedProbe\.guardedProbeFetch\(url, \{\n    method: "POST",/, 'AJAX POST rides the full chain');
});

await t('Q② followRedirectChain: private entry refused BEFORE any dial (loopback server sees zero requests)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  let hits = 0;
  const server = (await import('node:http')).createServer(() => { hits++; });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    await assert.rejects(() => he.followRedirectChain(`http://127.0.0.1:${port}/hop1`, {}), () => true, 'loopback entry refused');
    assert.equal(hits, 0, 'refused BEFORE the socket (was: -I -L dialed intermediate hops unchecked)');
  } finally {
    server.close();
  }
});

await t('Q② fetchViaPlainFetch + _postViaFetch: boundedProbeText replaces uncapped res.text() (Q⑥)', async () => {
  assert.match(hesrc, /return guardedProbe\.boundedProbeText\(res, 30 \* 1024 \* 1024\);/, 'plain rung: 30MB curl parity');
  assert.match(hesrc, /return guardedProbe\.boundedProbeText\(res, 1024 \* 1024\);/, 'AJAX rung: 1MB (tiny JSON)');
  assert.doesNotMatch(hesrc, /return res\.text\(\);/, 'no uncapped res.text() left in the file');
});

// ─── Q④ recursion guard ─────────────────────────────────────────────────────
await t('Q④ recursion: depth cap rejects without any dial (bar 10; run-12 drove 300 deep)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  await assert.rejects(
    () => he.resolveHubDriveUrl('https://hubdrive.tips/file/abc', { depth: he._internals.HUBDRIVE_MAX_DEPTH + 1, visited: new Set() }),
    (e) => /depth exceeded/.test(e.message),
  );
});

await t('Q④ recursion: visited-set breaks the cycle (success-only cache writes never would have)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  await assert.rejects(
    () => he.resolveHubDriveUrl('https://hubdrive.tips/file/abc', { depth: 0, visited: new Set(['https://hubdrive.tips/file/abc']) }),
    (e) => /cycle detected/.test(e.message),
  );
});

await t('Q④ ctx threading: AJAX parse → resolveHubDriveUrl recursion carries depth+1 + shared visited (source)', async () => {
  assert.match(hesrc, /function _resolveHubDriveViaAjax\(hubdriveUrl, fileId, ctx\)/, 'AJAX resolver takes ctx');
  assert.match(hesrc, /function _parseHubDriveAjaxResponse\(body, ctx\)/, 'parser takes ctx');
  assert.match(hesrc, /resolveHubDriveUrl\(fileUrl, \{ depth: ctx\.depth \+ 1, visited: ctx\.visited \}\)/, 'depth+1 + shared set on the recursive call');
  assert.match(hesrc, /ctx\.visited\.add\(cacheKey\);/, 'visited before the AJAX call');
});

// ─── Q⑤ unknown-family fail-closed + Q⑦ anchored pins ──────────────────────
await t('Q⑤ AJAX unknown family → null (was: any public URL adopted as-is + cached 90s)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  const P = he._internals._parseHubDriveAjaxResponse;
  const out = P(JSON.stringify({ code: '200', file: 'https://random-cdn.example.org/file/x' }));
  assert.equal(out, null, 'fail-closed → page-scrape fallback (verified HOLDING)');
  assert.match(hesrc, /return null;\n  \} catch \(e\) \{\n    return null;\n  \}\n\}/, 'the as-is return is gone');
});

await t('Q⑦ anchored pins: honest googleusercontent adopted, poison shapes refused', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  const P = he._internals._parseHubDriveAjaxResponse;
  assert.equal(P(JSON.stringify({ code: '200', file: 'https://video-downloads.googleusercontent.com/real/path' })), 'https://video-downloads.googleusercontent.com/real/path', 'hostname-equality admits the real host');
  assert.equal(P(JSON.stringify({ code: '200', file: 'https://video-downloads.googleusercontent.com.evil.tld/a' })), null, 'suffix ride-along refused');
  assert.equal(P(JSON.stringify({ code: '200', file: 'https://public.tld/?u=video-downloads.googleusercontent.com/x' })), null, 'query-substring refused');
  assert.doesNotMatch(hesrc, /indexOf\("video-downloads\.googleusercontent\.com"\)/, 'unanchored substring fully removed');
});

await t('Q⑦ master dispatch anchored pin: independent sink closed (resolveDownloadUrl)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  const poison = await he.resolveDownloadUrl('https://public.example.com/?u=https://video-downloads.googleusercontent.com/x');
  assert.equal(poison, null, 'substring-in-query no longer adopted at the boundary');
  const honest = await he.resolveDownloadUrl('https://video-downloads.googleusercontent.com/real');
  assert.equal(honest, 'https://video-downloads.googleusercontent.com/real', 'honest boundary URL still passes');
});

// ─── regressions the sweep must not break ────────────────────────────────────
await t('API surface preserved: hub_extractor exports unchanged for hdhub4u/moviesdrive (+additive seam only)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  for (const k of ['resolveHubcloudUrl', 'resolveHubcdnUrl', 'resolveHubDriveUrl', 'resolveLinkProtectorUrl', 'resolveFromLinkProtector', 'resolvePixeldrainUrl', 'resolveDownloadUrl', 'resolveBatch', 'lazyResolveDownloadUrl', 'lazyResolveHubcloudUrl', 'lazyResolveHubDriveUrl', 'LAZY_EXTRACT', 'fetchText', 'followRedirectChain', 'extractMetadata', 'findCountryCodes', 'findHeight', 'parseBytes', 'resolutionCache', 'stripQueryParams', 'getCached', 'setCached', 'evictExpired', 'HUBCLOUD_CACHE_TTL', 'DEFAULT_EVICTION_THRESHOLD', 'DEAD_HUBCLOUD_HOSTS', 'HUB_HOST_PATTERN', 'HUBDRIVE_HOST_PATTERN', 'HUBDRIVE_AJAX_URL', 'isDeadHost', 'isPrivateUrl', 'isSafeUrl', 'USER_AGENT', 'FULL_HEADERS']) {
    assert.ok(k in he, `export ${k} preserved`);
  }
  assert.ok(he._internals && he._internals._parseHubDriveAjaxResponse, 'additive _internals seam present');
});

await t('anisnatch API surface preserved: getStreams/matchAnime/getSession/_internals', async () => {
  const m = req('../src/nuvio/anisnatch.cjs');
  assert.equal(typeof m.getStreams, 'function');
  assert.equal(typeof m.matchAnime, 'function');
  assert.equal(typeof m.getSession, 'function');
  assert.ok(m._internals && typeof m._internals.decryptResponse === 'function' && typeof m._internals.probeStream === 'function');
});

await t('loadGotScraping contract intact (anisnatch still loads got through the shared helper)', async () => {
  const { loadGotScraping } = await import('../src/nuvio/got_scraping_helper.cjs');
  assert.equal(typeof loadGotScraping, 'function');
  const g = await loadGotScraping();
  assert.ok(g === false || typeof g === 'function', 'loader resolves (false when got-scraping unavailable)');
});

console.log(`\ntask340 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
