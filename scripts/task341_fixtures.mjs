// Task 341 (run-12 documented residuals cleared) — offline verification fixtures.
// Clears the three named residuals from memory §337 / worklog Task 340, in the
// recorded order:
//   R① anisnatch probeStream argv duplication (curl received the URL operand
//      TWICE — one probe invocation = two dials of an upstream-adopted URL)
//   R② hub_extractor isDeadHost canonicalization (root-dot escape measured —
//      "hubcloud.ink." slipped the exact Set lookup and the dead mirror dialed)
//   R③ hub_extractor resolutionCache policy tag (cross-domain cache-hit reuse
//      measured — a hubcloud-family write satisfied a hubcdn-family read once
//      the query-stripped keys collided)
// Offline by construction: the probeStream argv fixture patches execFile BEFORE
// anisnatch's first require (the module destructures execFile at load), so the
// only network-adjacent step is the entry policy's public-name DNS check on
// api.github.com — the same check the Task-340 fixtures already rely on for
// refusal shapes. Loopback + source probes otherwise, task340 style.
import { strict as assert } from 'assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const req = createRequire(import.meta.url);

let pass = 0, fail = 0;
const t = async (name, fn) => {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name} — ${e?.message || e}`); }
};

const asrc = readFileSync(new URL('../src/nuvio/anisnatch.cjs', import.meta.url), 'utf8');
const hesrc = readFileSync(new URL('../src/nuvio/hub_extractor.cjs', import.meta.url), 'utf8');

// ─── R① probeStream argv dedup ───────────────────────────────────────────────
await t('R① probeStream: URL operand appears EXACTLY ONCE in the curl argv (the measured "curl ×2" class closed)', async () => {
  // Patch child_process BEFORE anisnatch's FIRST require — the module
  // destructures execFile at load time. The fake never spawns a socket.
  const cp = req('child_process');
  const orig = cp.execFile;
  const calls = [];
  cp.execFile = (file, args, opts, cb) => {
    calls.push({ file, args });
    cb(null, Buffer.alloc(2048, 0x30)); // >1024 → honest ok verdict for a direct file
  };
  try {
    const m = req('../src/nuvio/anisnatch.cjs');
    const t0 = performance.now();
    const v = await m._internals.probeStream('https://api.github.com/task341-fixture/probe.bin', 'https://api.github.com/', false);
    const ms = performance.now() - t0;
    assert.equal(v.ok, true, 'honest probe verdict unchanged for a passing body');
    assert.ok(ms < 3000, `probe fast (${ms.toFixed(0)}ms)`);
    assert.equal(calls.length, 1, 'exactly ONE curl invocation (got fallback not needed when curl succeeds)');
    const urlOps = calls[0].args.filter((a) => a === 'https://api.github.com/task341-fixture/probe.bin').length;
    assert.equal(urlOps, 1, `URL operand once in argv (was 2: args.push(url) + curlRaw's '--' url) — got ${urlOps}`);
    assert.equal(calls[0].args[calls[0].args.length - 1], 'https://api.github.com/task341-fixture/probe.bin', 'URL rides as the final operand after --');
  } finally {
    cp.execFile = orig;
  }
});

await t('R① source: probeStream no longer pushes the URL into args; curlRaw owns the single operand', async () => {
  const region = asrc.slice(asrc.indexOf('async function probeStream'), asrc.indexOf('main entry'));
  assert.doesNotMatch(region, /args\.push\(url\)/, 'the duplicated operand push is gone');
  assert.match(asrc, /\.\.\.args, '--', url\]/, 'curlRaw appends the operand exactly once');
  // other curlRaw call sites never included the URL in args — spot-check they are untouched
  assert.match(asrc, /await curlRaw\(url, \['-X', 'POST'/, 'postOnce shape unchanged');
  // Task 342 superseded the old fabricated-200 shape here (run-12 residual
  // "curl fallback fakes status 200" cleared — the rung now rides
  // curlRawWithStatus and reports the REAL status); pin the NEW shape.
  assert.match(asrc, /return await curlRawWithStatus\(url, args\);/, 'fetchWithReferer curl rung = curlRawWithStatus (Task 342 real-status shape)');
});

// ─── R② isDeadHost canonicalization ─────────────────────────────────────────
await t('R② isDeadHost: root-dot + case canonicalized (the measured escape refused, honest mirrors live)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  assert.equal(he.isDeadHost('hubcloud.ink.'), true, 'trailing root dot — the measured escape (was false → dead mirror dialed)');
  assert.equal(he.isDeadHost('hubcloud.ink..'), true, 'multiple root dots');
  assert.equal(he.isDeadHost('HUBCLOUD.INK.'), true, 'case + root dot');
  assert.equal(he.isDeadHost('hubcloud.ink'), true, 'plain dead host unchanged');
  assert.equal(he.isDeadHost('hubcloud.co'), true, 'second dead host unchanged');
  assert.equal(he.isDeadHost('hubcloud.cx.'), false, 'honest LIVE mirror with a root dot stays live');
  assert.equal(he.isDeadHost('hubcloud.cx'), false, 'honest live mirror unchanged');
  assert.equal(he.isDeadHost(''), false, 'empty hostname fail-open here (the egress guard owns private-name refusal)');
});

await t('R② resolveHubcloudUrl: dead mirror via root-dot refused PRE-DIAL (resolveDownloadUrl maps to null)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  await assert.rejects(
    () => he.resolveHubcloudUrl('https://hubcloud.ink./drive/abc'),
    (e) => /Dead HubCloud host/.test(e.message),
    'root-dot dead mirror rejected at the door (isSafeUrl passes it; the dead check is the only gate)',
  );
  await assert.rejects(
    () => he.resolveHubcloudUrl('https://HUBCLOUD.CO.'),
    (e) => /Dead HubCloud host/.test(e.message),
    'case+root-dot shape rejected too',
  );
  assert.equal(await he.resolveDownloadUrl('https://video-downloads.googleusercontent.com/task341-honest'), 'https://video-downloads.googleusercontent.com/task341-honest', 'honest boundary dispatch unchanged');
});

// ─── R③ resolutionCache policy tag ──────────────────────────────────────────
await t('R③ policy tag: cross-family reads are MISSES (the measured reuse shape refused)', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  he.resolutionCache.clear();
  try {
    he.setCached('k341', 'https://video-downloads.googleusercontent.com/a', 'hubcloud');
    assert.equal(he.getCached('k341', 'hubcdn'), null, 'hubcdn read refuses a hubcloud-family entry (was: served — the measured cross-domain reuse)');
    assert.equal(he.getCached('k341', 'hubdrive'), null, 'hubdrive read refuses too');
    assert.equal(he.getCached('k341'), null, 'untagged legacy read refuses a tagged entry (fail-closed)');
    assert.equal(he.getCached('k341', 'hubcloud'), 'https://video-downloads.googleusercontent.com/a', 'same-policy hit unchanged');
    // legacy no-tag round-trip preserved (exported API surface stays behavioral)
    he.setCached('k341-legacy', 'https://x.test/legacy');
    assert.equal(he.getCached('k341-legacy'), 'https://x.test/legacy', 'legacy 2-arg write → 1-arg read hits');
    assert.equal(he.getCached('k341-legacy', 'hubcloud'), null, 'tagged read refuses an untagged entry');
  } finally {
    he.resolutionCache.clear();
  }
});

await t('R③ end-to-end: the query-stripped key collision does NOT cross resolver families', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  he.resolutionCache.clear();
  try {
    // The run-12 measured shape: two DIFFERENT-family source URLs whose
    // query-stripped keys collide (the unanchored dispatch regexes make both
    // reachable). The old cache served the hubcloud-family value to the
    // hubcdn resolver — a value its own policy never validated.
    const hubcloudSource = 'https://public.example.com/f?x=https://hubcloud.cx/drive/1';
    const hubcdnSource = 'https://public.example.com/f?u=https://hubcdn.sbs/file/1';
    const k1 = he.stripQueryParams(hubcloudSource);
    const k2 = he.stripQueryParams(hubcdnSource);
    assert.equal(k1, k2, 'premise: the stripped keys collide (measured)');
    he.setCached(k1, 'https://video-downloads.googleusercontent.com/hubcloud-family', 'hubcloud');
    assert.equal(he.getCached(k2, 'hubcdn'), null, 'hubcdn resolver now resolves FRESH under its own policy');
    he.setCached(k2, 'https://video-downloads.googleusercontent.com/hubcdn-family', 'hubcdn');
    assert.equal(he.getCached(k2, 'hubcdn'), 'https://video-downloads.googleusercontent.com/hubcdn-family', 'own-family write/hit unchanged');
  } finally {
    he.resolutionCache.clear();
  }
});

await t('R③ source: all three resolvers tag reads AND writes; TTL/eviction untouched', async () => {
  assert.match(hesrc, /getCached\(cacheKey, POLICY_HUBCLOUD\)/, 'hubcloud read tagged');
  assert.match(hesrc, /setCached\(cacheKey, gdriveUrl, POLICY_HUBCLOUD\)/, 'hubcloud write tagged');
  assert.match(hesrc, /getCached\(cacheKey, POLICY_HUBCDN\)/, 'hubcdn read tagged');
  assert.match(hesrc, /setCached\(cacheKey, gdriveUrl, POLICY_HUBCDN\)/, 'hubcdn write tagged');
  assert.match(hesrc, /getCached\(cacheKey, POLICY_HUBDRIVE\)/, 'hubdrive read tagged');
  assert.match(hesrc, /setCached\(cacheKey, gdriveUrl, POLICY_HUBDRIVE\)/, 'hubdrive writes tagged (both branches)');
  assert.match(hesrc, /var POLICY_HUBCLOUD = "hubcloud";/, 'policy constants defined');
  assert.doesNotMatch(hesrc, /getCached\(cacheKey\);/, 'no untagged resolver reads left');
});

await t('R③ TTL still enforced on tagged entries + additive exports present', async () => {
  const he = req('../src/nuvio/hub_extractor.cjs');
  for (const k of ['getCached', 'setCached', 'resolutionCache', 'stripQueryParams', 'isDeadHost', 'evictExpired', 'POLICY_HUBCLOUD', 'POLICY_HUBCDN', 'POLICY_HUBDRIVE']) {
    assert.ok(k in he, `export ${k} preserved/present`);
  }
  he.setCached('k341ttl', 'https://x.test/t', 'hubcloud');
  const e = he.resolutionCache.get('k341ttl');
  e.ts = Date.now() - (he.HUBCLOUD_CACHE_TTL + 1000);
  assert.equal(he.getCached('k341ttl', 'hubcloud'), null, 'expired tagged entry misses (TTL unchanged)');
  he.resolutionCache.delete('k341ttl');
  // eviction sweep still expired-only: fresh entries survive, expired purge
  he.resolutionCache.clear();
  for (let i = 0; i <= he.DEFAULT_EVICTION_THRESHOLD; i++) he.setCached('k341evict' + i, 'https://x.test/' + i, 'hubcloud');
  assert.equal(he.resolutionCache.size, he.DEFAULT_EVICTION_THRESHOLD + 1, 'fresh entries survive the threshold sweep (TTL-only purge, unchanged)');
  he.resolutionCache.get('k341evict0').ts = Date.now() - (he.HUBCLOUD_CACHE_TTL + 1000);
  he.resolutionCache.get('k341evict1').ts = Date.now() - (he.HUBCLOUD_CACHE_TTL + 1000);
  he.setCached('k341evict-new', 'https://x.test/new', 'hubcloud'); // crosses threshold again → sweep
  assert.equal(he.resolutionCache.size, he.DEFAULT_EVICTION_THRESHOLD, 'expired entries purged on the sweep; fresh kept');
  he.resolutionCache.clear();
});

console.log(`\ntask341 fixtures: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
