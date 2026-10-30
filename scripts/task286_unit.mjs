// Task 286 unit — keyed-provider auth-failure cooldown + honest diagnostics.
// MOCK fetcher (no network): exercises both 4xx shapes the real Fetcher can
// produce (status-branch return AND HttpError-style throw with .status).
// Distinct syncIds force fresh engine rounds (distinct search fingerprints);
// KEY_A/KEY_B differ in the TAIL so key-fingerprint scoping is exercised.
import { createRequire } from 'node:module';
const require_ = createRequire(import.meta.url);
const {
  fetchProviderSubtitles, testSubKey, _resetAuthCooldownForTest,
  _resetEnvKeysCacheForTest, authCooldownState,
} = await import('../src/utils/subtitleProviders.js');

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log(`  PASS ${name}`); } else { fail++; console.log(`  FAIL ${name}`); } };

function makeMock(behavior) {
  return { fetchWithTimeout: async (ctx, url, options = {}) => behavior(String(url.href || url), options) };
}
const JSON_HDRS = { 'content-type': 'application/json' };
const subdl403 = (mode) => makeMock((u) => {
  if (u.includes('api.subdl.com')) {
    if (mode === 'throw') { const e = new Error(''); e.status = 403; throw e; }
    return { status: 403, statusText: 'Forbidden', headers: JSON_HDRS, data: JSON.stringify({ status: false, statusCode: 403, error: 'not_authorized', message: 'Not Authorized' }) };
  }
  return { status: 200, statusText: 'OK', headers: JSON_HDRS, data: '[]' };
});

const Q = (keys, syncId = 'task286-unit') => ({
  imdbId: 'tt1375666', tmdbId: 1311031, type: 'movie',
  hostUrl: 'http://localhost:7161', syncId,
  primaryLangs: ['en'], secondaryLangs: [], dual: false,
  keys, keysDisabled: false,
});
const KEY_A = 'AA1111111111111111111111111111AA'; // tail …11AA
const KEY_B = 'BB2222222222222222222222222222BB'; // SAME length, DIFFERENT tail

console.log('── 1. subdl 403 (status-branch) arms cooldown + honest log ──');
_resetAuthCooldownForTest(); _resetEnvKeysCacheForTest();
{
  const f = subdl403('status');
  const r1 = await fetchProviderSubtitles(f, {}, Q({ subdl_api_key: KEY_A }, 'u1a'));
  ok(r1.logs.some((l) => l.includes('subdl auth rejected (HTTP 403')), 'log names HTTP 403 (was bare "subdl fail: Error")');
  ok(r1.logs.some((l) => l.includes('2000 searches / 50 downloads')), 'log carries the free-tier quota hint');
  ok(r1.perProvider?.subdl?.authCooldownMin >= 1 && r1.perProvider.subdl.authCooldownMin <= 20, `perProvider subdl cooldown ${r1.perProvider?.subdl?.authCooldownMin}m`);
  ok(r1.keyedAuthIssue === true, 'result carries keyedAuthIssue=true (rich-TTL gate input)');
  // Distinct syncId → distinct fp → the job path re-runs and the SEARCHER's
  // cooldown skip fires (same-fp rounds legitimately serve the 10min cache).
  const r2 = await fetchProviderSubtitles(f, {}, Q({ subdl_api_key: KEY_A }, 'u1b'));
  ok(r2.logs.some((l) => l.includes('subdl: auth-fail cooldown')), 'next fresh round SKIPS upstream (cooldown log)');
  ok(!r2.logs.some((l) => l.includes('subdl auth rejected (HTTP')), 'no second upstream 403 round while cooled');
}

console.log('── 2. same-length DIFFERENT-tail key re-arms + re-searches ──');
{
  const f = subdl403('status');
  const r = await fetchProviderSubtitles(f, {}, Q({ subdl_api_key: KEY_B }, 'u2'));
  ok(r.logs.some((l) => l.includes('subdl auth rejected (HTTP 403')), 'KEY_B got a REAL search round (cooldown is key-scoped)');
  ok(!r.logs.some((l) => l.includes('auth-fail cooldown')), 'KEY_B was not blocked by KEY_A cooldown');
}

console.log('── 3. HttpError-throw shape (real Fetcher 4xx) also arms cooldown ──');
_resetAuthCooldownForTest();
{
  const f = subdl403('throw');
  const r = await fetchProviderSubtitles(f, {}, Q({ subdl_api_key: KEY_A }, 'u3'));
  ok(r.logs.some((l) => l.includes('subdl auth rejected (HTTP 403')), 'throw-path 403 surfaces honestly (was "subdl fail: Error")');
  ok(Boolean(r.perProvider?.subdl?.authCooldownMin), 'cooldown armed from the throw path');
}

console.log('── 4. testSubKey subdl rejection message carries quota hint ──');
_resetAuthCooldownForTest();
{
  const f = subdl403('status');
  const v = await testSubKey(f, {}, 'subdl', KEY_A);
  ok(v.valid === false, 'test verdict false');
  ok(/not authorized/i.test(v.message) && /2,000 searches/.test(v.message), `message: "${v.message.slice(0, 90)}…"`);
  ok(Boolean(authCooldownState({ subdl_api_key: KEY_A }).subdl?.cooldownMin), 'test rejection ALSO arms the engine cooldown');
  ok(!authCooldownState({ subdl_api_key: KEY_B }).subdl, 'cooldown is key-scoped (KEY_B unaffected)');
}

console.log('── 5. jimaku auth failure stops the ladder (no "no entry" lie) ──');
_resetAuthCooldownForTest();
{
  let anilistHits = 0;
  const f = makeMock((u) => {
    if (u.includes('jimaku.cc')) { const e = new Error(''); e.status = 401; throw e; }
    if (u.includes('anilist.co')) { anilistHits++; return { status: 200, statusText: 'OK', headers: JSON_HDRS, data: JSON.stringify({ data: { Page: { media: [] } } }) }; }
    return { status: 200, statusText: 'OK', headers: JSON_HDRS, data: '[]' };
  });
  const r = await fetchProviderSubtitles(f, {}, Q({ jimaku_api_key: 'JJKEY111111' }, 'u5'));
  ok(r.logs.some((l) => l.includes('jimaku auth rejected (HTTP 401') && l.includes('ladder skipped')), 'jimaku names the 401 + ladder skip (throw path)');
  ok(!r.logs.some((l) => l.includes('no entry for tmdb/anilist/title')), 'the misleading "no entry" summary is GONE');
  ok(anilistHits === 0, `anilist hammered ${anilistHits}× after auth fail (must be 0)`);
  // status-branch shape
  const f2 = makeMock((u) => u.includes('jimaku.cc')
    ? { status: 401, statusText: 'Unauthorized', headers: JSON_HDRS, data: JSON.stringify({ error: 'unauthorized', code: 7 }) }
    : { status: 200, statusText: 'OK', headers: JSON_HDRS, data: '[]' });
  const r2 = await fetchProviderSubtitles(f2, {}, Q({ jimaku_api_key: 'JJKEY222222' }, 'u5b'));
  ok(r2.logs.some((l) => l.includes('jimaku auth rejected (HTTP 401')), 'jimaku status-branch 401 surfaces');
}

console.log('── 6. wyzie 403 message + cooldown ──');
_resetAuthCooldownForTest();
{
  const f = makeMock((u) => u.includes('sub.wyzie.io')
    ? { status: 403, statusText: 'Forbidden', headers: JSON_HDRS, data: JSON.stringify({ code: 403, message: 'Invalid API key' }) }
    : { status: 200, statusText: 'OK', headers: JSON_HDRS, data: '[]' });
  const r = await fetchProviderSubtitles(f, {}, Q({ wyzie_api_key: 'WYKEY111111' }, 'u6'));
  ok(r.logs.some((l) => l.includes('wyzie auth rejected (HTTP 403')), 'wyzie names the 403');
  const v = await testSubKey(f, {}, 'wyzie', 'WYKEY111111');
  ok(/invalid or expired/.test(v.message), `test message: "${v.message}"`);
}

console.log('── 7. a successful key clears any cooldown (authClear) ──');
_resetAuthCooldownForTest();
{
  authCooldownState; // noop reference
  const f = subdl403('status');
  const vBad = await testSubKey(f, {}, 'subdl', 'CC3333333333');
  ok(vBad.valid === false && Boolean(authCooldownState({ subdl_api_key: 'CC3333333333' }).subdl), 'armed by failed test');
  const fOk = makeMock((u) => u.includes('api.subdl.com')
    ? { status: 200, statusText: 'OK', headers: JSON_HDRS, data: JSON.stringify({ status: true, subtitles: [] }) }
    : { status: 200, statusText: 'OK', headers: JSON_HDRS, data: '[]' });
  const vOk = await testSubKey(fOk, {}, 'subdl', 'CC3333333333');
  ok(vOk.valid === true, 'valid test passes');
  ok(!authCooldownState({ subdl_api_key: 'CC3333333333' }).subdl, 'successful test CLEARS the cooldown');
}

console.log(`\n${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
