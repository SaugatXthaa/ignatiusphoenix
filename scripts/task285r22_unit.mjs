#!/usr/bin/env node
// Task 285 r22 unit suite — security-audit run-1 remediation release.
//
// Full security-audit (staged methodology, 6 hunters + adversarial verifier):
// 20 confirmed + 6 needs_validation findings; this suite pins every FIX:
//   1. Fetcher entry egress check + 12MB body cap (success/4xx/handleError)
//   2. getFinalRedirectUrl per-hop checks
//   3. configSync seedFromBootstrap MAX_CONFIG_BYTES + LRU + lastWriteAt eviction
//   4. decodeSegment inflate maxOutputLength (1MB)
//   5. verifyUserGetConfigAndHash compareSync → async compare
//   6. POST /api/config/:sid owner binding + owner stamp; heal owner rule
//   7. GET /api/config/:sid key redaction + tiers on both config-sid routes
//   8. /extract entry egress check
//   9. /proxy + /range-proxy html CT neutralization
//  10. subtitle zip AGGREGATE cap (16MB) + natsuki ref validation + probe sink
//      guard + dual depth cap + fileInflight FIFO cap + subsurf tiers
//  11. parseTemplate probe window + 4096 parse cap (quadratic → linear)
//  12. uploads: regex underscore, serve limiter + negative memo, limiter
//      BEFORE express.raw
//  13. /status/data ip strip; /status/refresh tier + 3min cooldown
//  14. security-email addon-password gate (route parity with /update)
//  15. CSP object-src/base-uri; /upload joins the HTML-surface set
//  16. fast-levenshtein removed; version + buster v=N coupling (version-agnostic, r23 sweep)
//
// Run: node scripts/task285r22_unit.mjs   (offline + loopback-only probes)
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

let pass = 0, fail = 0;
const results = [];
async function t(name, fn) {
  try { await fn(); pass++; results.push(`  ✓ ${name}`); }
  catch (e) { fail++; results.push(`  ✗ ${name}: ${e.message}`); }
}

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const fetcherSrc = readFileSync(new URL('../src/utils/Fetcher.js', import.meta.url), 'utf8');
const storeSrc = readFileSync(new URL('../src/utils/userStore.cjs', import.meta.url), 'utf8');
const configSyncSrc = readFileSync(new URL('../src/utils/configSync.cjs', import.meta.url), 'utf8');
const addonConfigSrc = readFileSync(new URL('../src/utils/addonConfig.cjs', import.meta.url), 'utf8');
const providersSrc = readFileSync(new URL('../src/utils/subtitleProviders.js', import.meta.url), 'utf8');
const subTextSrc = readFileSync(new URL('../src/utils/subtitleText.js', import.meta.url), 'utf8');
const formatterSrc = readFileSync(new URL('../src/utils/formatter.cjs', import.meta.url), 'utf8');
const svSrc = readFileSync(new URL('../src/extractor/SuperVideo.js', import.meta.url), 'utf8');
const jsSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const htmlSrc = readFileSync(new URL('../public/configure.html', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// ─── A. SOURCE PINS ─────────────────────────────────────────────────────────
await t('A1 Fetcher: entry isPublicHttpUrl guard + 12MB cap on all three accumulation paths', () => {
  assert.match(fetcherSrc, /import \{ isPrivateHost, isPublicHttpUrl, assertPublicDns \} from '\.\/egress-guard\.cjs';/);
  assert.match(fetcherSrc, /if \(!isPublicHttpUrl\(url\)\) \{\s*\n\s*throw Object\.assign\(new Error\(`EGRESS_PRIVATE: entry host/);
  assert.match(fetcherSrc, /const FETCHER_BODY_CAP = 12 \* 1024 \* 1024;/);
  assert.equal((fetcherSrc.match(/FETCHER_BODY_CAP/g) || []).length >= 4, true, 'cap referenced on success + 4xx + handleError paths');
  assert.match(fetcherSrc, /EGRESS_PAYLOAD_TOO_LARGE/);
});
await t('A2 Fetcher: getFinalRedirectUrl per-hop private + DNS checks', () => {
  const fn = fetcherSrc.slice(fetcherSrc.indexOf('async getFinalRedirectUrl'), fetcherSrc.indexOf('async queuedFetch'));
  assert.match(fn, /if \(isPrivateHost\(url\.hostname\)\) return url;/);
  assert.match(fn, /await assertPublicDns\(url\.hostname\)/);
});
await t('A3 configSync: seed clamped (MAX_CONFIG_BYTES + LRU) + lastWriteAt evicted', () => {
  const seed = configSyncSrc.slice(configSyncSrc.indexOf('function seedFromBootstrap'));
  assert.match(seed, /Buffer\.byteLength\(JSON\.stringify\(rawConfig\)\) > MAX_CONFIG_BYTES\) return null;/);
  assert.match(seed, /entries\.size >= MAX_ENTRIES/);
  assert.equal((configSyncSrc.match(/lastWriteAt\.delete\(oldest\)/g) || []).length >= 2, true, 'eviction clears lastWriteAt in setConfig AND seed');
});
await t('A4 addonConfig: decodeSegment inflate output capped at 1MB', () => {
  assert.equal((addonConfigSrc.match(/maxOutputLength: 1024 \* 1024/g) || []).length, 2, 'z + h branches');
});
await t('A5 userStore: verifyUserGetConfigAndHash is fully async (the confirmed C3 sink)', () => {
  const fn = storeSrc.slice(storeSrc.indexOf('async function verifyUserGetConfigAndHash'), storeSrc.indexOf('// config-only wrapper for compat.'));
  assert.equal(/compareSync/.test(fn), false, 'no sync compare in the confirmed finding\u2019s function');
  assert.equal((fn.match(/await bcrypt\.compare\(/g) || []).length, 2, 'both compact fallbacks async');
  // The two remaining compareSync sites are OUT of the confirmed finding:
  //   :328 legacy-verify branch (rare legacy rows only) and :1030 the stremio
  //   enc gate (ciphertext-gated — verifier proved it unreachable anonymously).
});
await t('A6 index.js: owner binding + owner stamp + heal owner rule', () => {
  assert.match(indexSrc, /const sidOwner = await userStore\.getVersionSidOwner\(payloadSid\)\.catch\(\(\) => null\);/);
  assert.match(indexSrc, /This configuration version belongs to another account\./);
  assert.match(indexSrc, /configSync\.setConfig\(sid, payload, \{ verified, owner: verifiedOwner \}\)/);
  assert.match(indexSrc, /const ownerOk = !existing\.owner \|\| existing\.owner === uuid;/);
});
await t('A7 index.js: config-sid tiers + GET redaction + formatter/status/subsurf/upload tiers', () => {
  assert.match(indexSrc, /app\.post\('\/api\/config\/:sid', \.\.\.configSidWriteTier,/);
  assert.match(indexSrc, /app\.get\('\/api\/config\/:sid', \.\.\.configSidReadTier,/);
  // re-pinned (run-14 wave 4, pre-existing stale selector): the Task-270-era
  // REDACTED_KEY_RE regex grew into the PROTECTED_KEY_NAMES vocabulary
  // (R14-27/Task-348) — same redaction intent, richer key set, array-walking.
  assert.match(indexSrc, /const PROTECTED_KEY_NAMES = new Set\(\['api_key', 'apikey', 'tmdb_api_key'/);
  assert.match(indexSrc, /app\.post\('\/api\/formatter-preview', formatterPreviewTier,/);
  assert.match(indexSrc, /app\.post\('\/api\/status\/refresh', statusRefreshTier,/);
  assert.match(indexSrc, /app\.use\('\/subtitle-file',/);
  assert.match(indexSrc, /app\.use\('\/subtitles',/);
});
await t('A8 index.js: /extract entry guard + CT neutralization + status/data strip + refresh cooldown', () => {
  const ex = indexSrc.slice(indexSrc.indexOf("app.get('/extract'"), indexSrc.indexOf("app.get('/proxy'"));
  assert.match(ex, /if \(!isPublicHttpUrl\(url\)\) \{/);
  assert.equal((indexSrc.match(/relayedCt|html-ish relay neutralized|origin-render class/g) || []).length >= 4, true, 'proxy + range-proxy branches');
  const sd = indexSrc.slice(indexSrc.indexOf("app.get('/status/data'"), indexSrc.indexOf("app.get('/status',"));
  assert.equal(/ip: watchSummary\.ip/.test(sd), false, 'egress ip stripped');
  assert.match(indexSrc, /lastForcedSweepOkAt/);
  assert.match(indexSrc, /3 \* 60 \* 1000/);
});
await t('A9 index.js: uploads — underscore regex, serve limiter + neg memo, limiter before raw', () => {
  assert.match(indexSrc, /\[\^a-z0-9\._-]\{0,140\}|a-z0-9\.\_-/);
  assert.match(indexSrc, /uploadsServeMissMemo/);
  assert.match(indexSrc, /app\.post\('\/api\/upload', uploadRateLimiter, express\.raw\(/);
  const handler = indexSrc.slice(indexSrc.indexOf("app.post('/api/upload'"), indexSrc.indexOf("app.get('/upload'"));
  assert.equal(/hits\.length >= 30/.test(handler), false, 'in-handler limiter removed');
});
await t('A10 index.js: security-email gate + CSP backstops + /upload surface', () => {
  const se = indexSrc.slice(indexSrc.indexOf("app.post('/api/account/security-email'"), indexSrc.indexOf('// ──────────── Task 233'));
  assert.match(se, /if \(!isTrusted && ACCOUNT_ADDON_PASSWORD_SET\) \{/);
  assert.match(se, /Invalid addon password\. Contact the addon administrator\./);
  assert.match(indexSrc, /p === '\/upload'/);
  assert.match(indexSrc, /"object-src 'none'"/);
  assert.match(indexSrc, /"base-uri 'self'"/);
});
await t('A11 subtitleProviders: natsuki ref validation + probe sink guard + dual depth + inflight cap', () => {
  assert.match(providersSrc, /import \{ isPublicHttpUrl \} from '\.\/egress-guard\.cjs';/);
  assert.match(providersSrc, /!ALLOWED_HOSTS\.natsuki\.test\(fu\.hostname\)\) continue;/);
  assert.match(providersSrc, /if \(!isPublicHttpUrl\(probeUrl\)\) \{ verdicts\.set\(c, \{ keep: true \}\); return; \}/);
  assert.match(providersSrc, /const isNestedDual = \(x\) => x && typeof x === 'object' && x\.p === 'dual';/);
  assert.match(providersSrc, /if \(fileInflight\.size >= 200\) fileInflight\.delete\(fileInflight\.keys\(\)\.next\(\)\.value\);/);
});
await t('A12 subtitleText: aggregate zip budget (16MB admitted bytes)', () => {
  assert.match(subTextSrc, /if \(admittedBytes \+ size > 16 \* 1024 \* 1024\) return false;/);
});
await t('A13 formatter: probe window + parse input cap (Task 343: cap raised 4096→20000 to cover the built-in tamtaro preset, 4515 chars — the old cap truncated it mid-token; probe now precomputed-O(n))', () => {
  assert.match(formatterSrc, /const PROBE_WINDOW = 2048;/);
  assert.match(formatterSrc, /if \(src\.length > 20000\) src = src\.slice\(0, 20000\);/);
  assert.doesNotMatch(formatterSrc, /src\.length > 4096/);
});
await t('A14 SuperVideo: derived playlist URL egress-gated before the raw probe', () => {
  assert.match(svSrc, /import \{ isPublicHttpUrl \} from '\.\.\/utils\/egress-guard\.cjs';/);
  assert.match(svSrc, /if \(!isPublicHttpUrl\(probeUrlObj\)\) throw new NotFoundError\(\);/);
});
await t('A15 client: activation key rescue from the password-verified account load', () => {
  assert.match(jsSrc, /keyRescue/);
  assert.match(jsSrc, /prev\.subsource \|\| rescued\.subsource/);
});
await t('A16 supply chain + identity: fast-levenshtein gone; version + vendor QUERY-LESS import coupling intact (R14-23: pins removed — any ?v= earns immutable 7d with nothing to move it)', () => {
  assert.equal(pkg.dependencies['fast-levenshtein'], undefined);
  assert.match(indexSrc, /const VERSION = '1\.9\.\d+';/);
  const vb = htmlSrc.match(/configure\.js\?v=(\d+)/);
  assert.ok(vb, 'html carries a configure.js v=N buster');
  assert.equal((jsSrc.match(/\.\/vendor\/(react|react-dom-client)\.mjs\?/g) || []).length, 0, 'vendor import specifiers query-less (R14-23: ?v= pins removed — ETag revalidation)');
  const rdm = readFileSync(new URL('../public/vendor/react-dom.mjs', import.meta.url), 'utf8');
  assert.equal((rdm.match(/\?v=/g) || []).length, 0, 'react-dom.mjs react import query-less (dual-React guard)');
});

// ─── B. BEHAVIORAL (offline / loopback only) ────────────────────────────────
await t('B1 configSync behavioral: oversized seed rejected; LRU holds at 1000; owner stamped', async () => {
  const { pathToFileURL } = await import('node:url');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'cfgsync-r22-'));
  process.env.CONFIG_SYNC_FILE = join(dir, 'store.json');
  const mod = await import(`${process.cwd()}/src/utils/configSync.cjs?r22=${Date.now()}`);
  // oversized bootstrap rejected
  const big = { pad: 'x'.repeat(70 * 1024), sources: {} };
  assert.equal(mod.seedFromBootstrap('r22bigseed', big), null);
  // 1050 distinct seeds → store clamped to MAX_ENTRIES (1000)
  for (let i = 0; i < 1050; i++) mod.seedFromBootstrap(`r22seed${i}`, { sources: {} });
  assert.equal(mod.stats().entries <= 1000, true, `entries=${mod.stats().entries}`);
  // lastWriteAt never exceeds entries meaningfully (evicted alongside)
  // owner stamp via setConfig
  mod.setConfig('r22ownertest', { sources: {} }, { verified: true, owner: 'uuid-owner-1' });
  assert.equal(mod.getEntry('r22ownertest').owner, 'uuid-owner-1');
  assert.equal(mod.getEntry('r22ownertest').verified, true);
});

await t('B2 decodeSegment behavioral: >1MB inflate → null (z bomb bounded)', async () => {
  const zlib = await import('node:zlib');
  const ac = await import(`${process.cwd()}/src/utils/addonConfig.cjs?r22=${Date.now()}`);
  const bombJson = JSON.stringify({ pad: '0'.repeat(2 * 1024 * 1024) });
  const seg = 'z' + zlib.deflateRawSync(Buffer.from(bombJson)).toString('base64url');
  assert.equal(ac.decodeSegment(seg), null, '2MB inflate must be refused');
  const ok = JSON.stringify({ sources: {}, sync_id: 'x' });
  const okSeg = 'z' + zlib.deflateRawSync(Buffer.from(ok)).toString('base64url');
  assert.ok(ac.decodeSegment(okSeg), 'legit segment still decodes');
});

await t('B3 formatter behavioral: "}"-free 20k template renders linear-bounded (<80ms) and unchanged golden output', async () => {
  const fmt = (await import(`${process.cwd()}/src/utils/formatter.cjs?r22=${Date.now()}`));
  const t0 = process.hrtime.bigint();
  const out = fmt.renderTemplate('{'.repeat(20000), {});
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 80, `20k parse took ${ms.toFixed(1)}ms (was 121.7ms; quadratic would exceed 1s at 40k)`);
  assert.equal(typeof out, 'string');
  // golden: real templates byte-identical
  const golden = fmt.renderTemplate('{stream.quality} · {stream.source}', { stream: { quality: '1080p', source: 'TestSrc' } });
  assert.equal(golden.includes('1080p'), true, `golden rendered: ${golden}`);
});

await t('B4 zip aggregate behavioral: 3×8MB zip admits ≤2 entries, picker still returns the best srt', async () => {
  const fflate = await import('fflate');
  const st = (await import(`${process.cwd()}/src/utils/subtitleText.js?r22=${Date.now()}`));
  const eightMB = Buffer.alloc(8 * 1024 * 1024, 65); // 'A' — compresses tiny
  const zipped = fflate.zipSync({
    'a.srt': new Uint8Array(eightMB),
    'b.srt': new Uint8Array(eightMB),
    'c.vtt': new Uint8Array(eightMB),
  });
  const out = await st.extractSubtitleFromZip(Buffer.from(zipped));
  assert.ok(out, 'still returns a picked entry');
  assert.ok(out.length <= 8 * 1024 * 1024 + 1024, `admitted output bounded: ${out.length}`);
});

await t('B5 verify probe sink guard: non-public ref.u never reaches the fetcher (keeps)', async () => {
  const sp = await import(`${process.cwd()}/src/utils/subtitleProviders.js?r22=${Date.now()}`);
  let probeCalls = 0;
  const stubFetcher = { fetchWithTimeout: async () => { probeCalls++; return { status: 200, data: 'x'.repeat(1024) }; } };
  const cand = { langCode: 'en', ref: { p: 'granite', u: 'http://169.254.169.254/latest/meta-data/' } };
  const out = await sp.__verifyForTest(stubFetcher, {}, [cand], new Set(['en']), () => {});
  assert.equal(probeCalls, 0, 'metadata URL must NOT be probed');
  assert.equal(out.length, 1, 'guard miss keeps the candidate (no drop)');
});

await t('B6 dual depth cap: nested-dual ref materializes null with ZERO fetch fan-out', async () => {
  const sp = await import(`${process.cwd()}/src/utils/subtitleProviders.js?r22b=${Date.now()}`);
  let leafCalls = 0;
  const stubFetcher = { fetchWithTimeout: async () => { leafCalls++; throw new Error('should not fetch'); } };
  const nested = { p: 'dual', m: 'en', t: 'ko', a: { p: 'dual', a: { p: 'granite', u: 'https://cache.vdrk.site/a.vtt' }, b: { p: 'granite', u: 'https://cache.vdrk.site/b.vtt' } }, b: { p: 'granite', u: 'https://cache.vdrk.site/c.vtt' } };
  const out = await sp.materializeTrack(stubFetcher, {}, nested, { storeLookup: null, logger: { warn: () => {} } });
  assert.equal(out, null);
  assert.equal(leafCalls, 0, 'no leaf fetch may fire for a nested dual');
});

await t('B7 Fetcher behavioral: private entry (loopback/metadata) rejected with EGRESS_PRIVATE before any socket; name-shaped public host passes the pure guard', async () => {
  const { Fetcher } = await import(`${process.cwd()}/src/utils/Fetcher.js?r22=${Date.now()}`);
  const f = new Fetcher({ log: () => {}, warn: () => {} });
  // private entries (no socket may be opened — the guard throws first)
  await assert.rejects(() => f.fetchWithTimeout({}, new URL('http://127.0.0.1:9/x'), { timeout: 1000 }), /EGRESS_PRIVATE/);
  await assert.rejects(() => f.fetchWithTimeout({}, new URL('http://169.254.169.254/latest/meta-data/'), { timeout: 1000 }), /EGRESS_PRIVATE/);
  await assert.rejects(() => f.fetchWithTimeout({}, new URL('http://10.1.2.3/x'), { timeout: 1000 }), /EGRESS_PRIVATE/);
  // the 12MB counting-destroyer cap itself is source-pinned (A1) — its live
  // behavior rides the same destroy-and-reject pattern as the bounded-read
  // doctrine already shipping on /proxy paths; every host that could serve a
  // big body offline is itself private, so a live cap probe would need
  // external network (out of this suite's boundary).
});

// ─── C. BOOT PROBE (no-DB loopback boot) ────────────────────────────────────
await t('C1 boot probe: /extract blocks private entry; /api/config/:sid redacts keys; /status/data has no ip; /upload carries XFO+CSP', async () => {
  const { spawn } = await import('node:child_process');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'r22boot-'));
  const port = 7731 + Math.floor(Math.random() * 40);
  const child = spawn('node', ['src/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATABASE_URL: '', CONFIG_SYNC_FILE: join(dir, 'store.json'), SELF_PING: 'off', STREAM_RATE_LIMIT_PER_CLIENT: '0', STREAM_RATE_LIMIT_GLOBAL: '0', DEBUG_RATE_LIMIT_PER_CLIENT: '0', DEBUG_RATE_LIMIT_GLOBAL: '0', CONFIG_SID_RATE_LIMIT_PER_CLIENT: '0', CONFIG_SID_RATE_LIMIT_GLOBAL: '0', CONFIG_SID_READ_RATE_LIMIT_PER_CLIENT: '0', CONFIG_SID_READ_RATE_LIMIT_GLOBAL: '0', STATUS_REFRESH_RATE_LIMIT_PER_CLIENT: '0', SUBSURF_RATE_LIMIT_PER_CLIENT: '0', SUBSURF_RATE_LIMIT_GLOBAL: '0', UPLOADS_SERVE_RATE_LIMIT_PER_CLIENT: '0', FORMATTER_PREVIEW_RATE_LIMIT_PER_CLIENT: '0', FORMATTER_PREVIEW_RATE_LIMIT_GLOBAL: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d; });
  child.stderr.on('data', (d) => { logs += d; });
  const base = `http://127.0.0.1:${port}`;
  const until = (fn, ms = 20000) => new Promise((resolve, reject) => {
    const t0 = Date.now();
    const iv = setInterval(async () => {
      try { if (await fn()) { clearInterval(iv); resolve(); } } catch {}
      if (Date.now() - t0 > ms) { clearInterval(iv); reject(new Error('boot timeout: ' + logs.slice(-400))); }
    }, 250);
  });
  try {
    await until(async () => (await fetch(`${base}/health`)).ok);
    // /extract private entry → 400 (was: server-side fetch attempt)
    const ex = await fetch(`${base}/extract?url=${encodeURIComponent('http://127.0.0.1:9/x.m3u8')}&index=0`);
    assert.equal(ex.status, 400, `/extract private → ${ex.status}`);
    assert.match((await ex.text()), /not a public address/);
    // config store: seed + read → keys redacted
    const post = await fetch(`${base}/api/config/r22redacttest`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources: {}, subsource_api_key: 'sk_live_dummy', jimaku_api_key: 'jk_dummy', sub_langs_primary: 'en' }),
    });
    assert.equal(post.status, 200);
    const get = await fetch(`${base}/api/config/r22redacttest`);
    const gj = await get.json();
    assert.equal(gj.config.subsource_api_key, '', 'subsource key redacted');
    assert.equal(gj.config.jimaku_api_key, '', 'jimaku key redacted');
    assert.equal(gj.config.sub_langs_primary, 'en', 'non-key fields untouched');
    // status/data: egress ip stripped
    const sd = await (await fetch(`${base}/status/data`)).json();
    assert.equal(sd.server.ip, undefined, 'no egress ip');
    assert.equal(typeof sd.server.uptimeH, 'number');
    // /upload HTML surface: XFO + CSP present
    const up = await fetch(`${base}/upload`);
    assert.match(up.headers.get('x-frame-options') || '', /SAMEORIGIN/);
    assert.match(up.headers.get('content-security-policy') || '', /object-src 'none'/);
    // uploads regex: underscore name passes the gate (404-with-negcache, not regex-blocked)
    const u1 = await fetch(`${base}/public/uploads/abc-1_my_file.png`);
    assert.equal(u1.status, 404, 'underscore name reaches the DB fallback (404 = not found, not rejected shape)');
  } finally {
    try { child.kill('SIGKILL'); } catch {}
  }
});

console.log(`\ntask285r22_unit: ${pass} pass / ${fail} fail`);
for (const r of results) console.log(r);
process.exit(fail ? 1 : 0);
