// Task 356 — run-14 wave-4 fix fixtures (R14-18..24).
// Statics pin every fix site; behaviorals reproduce the candidate gates:
//   R14-18 /dl logSafe (LF-forgery dead), R14-19/20 no-store twins + 400 gate,
//   R14-21 hints global tier (ENV-armed 429), R14-22 ownerless passthrough +
//   consult static, R14-23 vendor query-less imports, R14-24 extractor cache
//   identity scoping (B never receives A's cookie; no-header sharing intact).
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';

let pass = 0, fail = 0;
const t = (ok, msg) => { if (ok) pass++; else { fail++; console.log('  FAIL:', msg); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const indexSrc = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const registrySrc = readFileSync(new URL('../src/extractor/ExtractorRegistry.js', import.meta.url), 'utf8');
const cfgSrc = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
const rdmSrc = readFileSync(new URL('../public/vendor/react-dom.mjs', import.meta.url), 'utf8');
const busterMd = readFileSync(new URL('../public/vendor/BUSTER.md', import.meta.url), 'utf8');

// ── statics ──
t(/logger\.log\(`\[\$\{ADDON_NAME\}\] dl: refusing non-public redirect target \(\$\{logSafe\(parsed\.r\)\}\)`\)/.test(indexSrc)
  && indexSrc.includes('logger.log(`[dl] ${logSafe(parsed.r)} resolved in ${Date.now() - t0}ms`)')
  && indexSrc.includes('logger.error(`[dl] ${logSafe(parsed.r)} resolve failed in ${Date.now() - t0}ms: ${logSafe(err.message)}`)'),
  'R14-18: all three /dl log sites ride logSafe (incl. err.message)');
t(/app\.get\('\/debug\/configsync', \(req, res\) => \{\n  \/\/ R14-19[\s\S]*?res\.setHeader\('Cache-Control', 'no-store'\);/.test(indexSrc),
  'R14-19: /debug/configsync sends no-store (sibling parity)');
t(/async \(req, res\) => \{\n  try \{\n    \/\/ R14-20[\s\S]*?res\.setHeader\('Cache-Control', 'no-store'\);[\s\S]*?if \(!userStore\.isUuid\(uuid\)\) return res\.status\(400\)\.json\(\{ error: 'Invalid UUID format' \}\);/.test(indexSrc),
  'R14-20: is-trusted sends no-store + isUuid 400 shape gate');
t(/const HINTS_LIMIT_GLOBAL = envNum\(process\.env\.HINTS_RATE_LIMIT_GLOBAL, 600\);/.test(indexSrc)
  && indexSrc.includes("mkTier(HINTS_LIMIT_GLOBAL, () => 'global', 'hints-global'), mkTier(HINTS_LIMIT_PER_CLIENT, xffClientKey, 'hints-per-client')"),
  'R14-21: install-hints mounts the doctrine pair (global 600 ENV-tunable + per-client)');
t(/if \(!verified && isVersionSid\(payloadSid\)\) \{\n    const durableOwner = await userStore\.getVersionSidOwner\(payloadSid\)\.catch\(\(\) => null\);\n    if \(durableOwner\) \{\n      return res\.status\(403\)\.json\(\{ ok: false, error: 'This configuration version belongs to another account\.' \}\);\n    \}\n  \}/.test(indexSrc),
  'R14-22: unverified writes to durably-owned version sids refused (ownerless stay writable)');
t(!/\.\/vendor\/(react|react-dom-client)\.mjs\?/.test(cfgSrc) && rdmSrc.includes('from"./react.mjs"') && !/react\.mjs\?v=/.test(rdmSrc) && busterMd.includes('DO NOT reintroduce'),
  'R14-23: vendor imports query-less + BUSTER.md doctrine updated');
t(registrySrc.includes("const identityScope = meta?.requestHeaders && ctx?.configIdentity ? `__ci_${ctx.configIdentity}` : '';")
  && registrySrc.includes('${identityScope}`;'),
  'R14-24: extractor cacheKey scoped by configIdentity when requestHeaders present');

// ── R14-24 behavioral: the R14-02 class is dead at the extractor tier ──
{
  const seen = [];
  const stub = {
    id: 'stubw4',
    supports: () => true,
    normalize: (u) => u,
    normalizeAsync: async (ctx, u) => u,
    extract: async (ctx, u, meta) => {
      seen.push(meta?.requestHeaders?.Cookie || null);
      return [{ name: 'stub', url: 'https://example.com/v.mp4', requestHeaders: meta?.requestHeaders, ttl: 600000 }];
    },
  };
  const { ExtractorRegistry } = await import('../src/extractor/ExtractorRegistry.js');
  const logger = { info: () => {}, warn: () => {}, error: () => {} };
  const reg = new ExtractorRegistry(logger, [stub]);
  const url = new URL('https://embed.example/page/1');
  const mk = (ci) => ({ configIdentity: ci, hostUrl: new URL('https://addon.example') });
  const metaA = { sourceId: 'aether', requestHeaders: { Cookie: 'ui=TOKEN-A' } };
  const metaB = { sourceId: 'aether', requestHeaders: { Cookie: 'ui=TOKEN-B' } };
  const rA = await reg.handle(mk('sync:a'), url, metaA);
  const rB = await reg.handle(mk('sync:b'), url, metaB);
  t(seen.length === 2, 'R14-24: identity B re-dials instead of receiving A\u2019s cached extraction');
  t(rB[0]?.requestHeaders?.Cookie === 'ui=TOKEN-B' && rA[0]?.requestHeaders?.Cookie === 'ui=TOKEN-A',
    'R14-24: B\u2019s cards carry B\u2019s own credential (A\u2019s cookie never crosses)');
  // honest-path control: WITHOUT requestHeaders the shared cache still dedupes
  seen.length = 0;
  const url2 = new URL('https://embed.example/page/2');
  const nA = await reg.handle(mk('sync:a'), url2, { sourceId: 'plain' });
  const nB = await reg.handle(mk('sync:b'), url2, { sourceId: 'plain' });
  t(seen.length === 1 && nA[0] === nB[0] && nA[0]?.name === 'stub',
    'R14-24 control: no-requestHeaders results keep sharing one extraction (zero honest-path change)');
  // same-identity second resolve still hits the cache (no extra dial)
  seen.length = 0;
  await reg.handle(mk('sync:a'), url, metaA);
  t(seen.length === 0, 'R14-24 control: same identity + same URL still cache-hits within TTL');
}

// ── behavioral server checks (boot on 7793; log to a scratch file) ──
const PORT = process.env.T356_PORT || 7793;
const LOG = new URL('./task356_boot.log', import.meta.url);
let child = spawn(process.execPath, ['src/index.js'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logTxt = '';
child.stdout.on('data', (d) => { logTxt += d; try { writeFileSync(LOG, logTxt); } catch {} });
child.stderr.on('data', (d) => { logTxt += d; try { writeFileSync(LOG, logTxt); } catch {} });
try {
  let up = false;
  for (let i = 0; i < 30 && !up; i++) {
    await sleep(500);
    try { up = (await fetch(`http://localhost:${PORT}/manifest.json`)).ok; } catch {}
  }
  t(up, 'boot: server up on ' + PORT);

  // R14-19: configsync no-store vs siblings
  const h = async (p) => await fetch(`http://localhost:${PORT}${p}`);
  t(!(await h('/debug/configsync')).headers.get('cache-control')?.includes('no-store') === false
    && (await h('/debug/configsync')).headers.get('cache-control') === 'no-store',
    'R14-19: /debug/configsync answers Cache-Control: no-store');
  t((await h('/debug/userstore')).headers.get('cache-control') === 'no-store',
    'R14-19 sibling: /debug/userstore still no-store');

  // R14-20: is-trusted no-store + shape gate
  t((await h('/api/config/is-trusted/2371a111-2222-4333-8444-5555666677aa')).headers.get('cache-control') === 'no-store',
    'R14-20: is-trusted answers no-store');
  t((await h('/api/config/is-trusted/not-a-uuid')).status === 400,
    'R14-20: malformed uuid → 400 (shape gate)');

  // R14-22: ownerless version-sid unverified write still lands (no-DB boot)
  const wr = await fetch(`http://localhost:${PORT}/api/config/vtask356seed`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source_cinewave: 'on', formatter_name: 'T356', sync_id: 'vtask356seed' }),
  });
  const wrj = await wr.json();
  t(wrj.ok === true && wrj.verified === false, 'R14-22: ownerless v-sid unverified write lands (Task-242 preserved)');
  const acct = await fetch(`http://localhost:${PORT}/api/config/u0123456789abcdef0123456789abcdef`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"x":"y"}',
  });
  t(acct.status === 403, 'R14-22 control: account-shaped sid still refused');

  // R14-18: LF forgery dead — the [dl] record must be one line with %XX escapes
  const payload = Buffer.from(JSON.stringify({ r: 'x\nFORGED-LINE' })).toString('base64url');
  await h(`/dl/${payload}`);
  await sleep(300);
  try { writeFileSync(LOG, logTxt); } catch {}
  const lines = logTxt.split('\n');
  const forged = lines.filter((l) => l.includes('FORGED-LINE'));
  t(forged.length === 1 && forged[0].includes('[dl]') && forged[0].includes('x%0AFORGED-LINE'),
    'R14-18: the [dl] log record carries the C0 bytes %XX-escaped — exactly ONE line mentions the payload (no forged second line)');

  // R14-23: query-less vendor import rides ETag revalidation (not immutable)
  const vend = await h('/public/vendor/react.mjs');
  t(vend.headers.get('cache-control') === 'public, max-age=0',
    'R14-23: query-less vendor asset revalidates (max-age=0, not immutable 7d)');
} catch (e) {
  fail++;
  console.log('  FAIL: behavioral block threw:', String(e).slice(0, 200));
} finally {
  try { child.kill('SIGKILL'); } catch {}
}

// ── R14-21 behavioral: global tier arms via ENV (fresh boot, limit 2) ──
{
  const PORT2 = Number(PORT) + 1;
  const child2 = spawn(process.execPath, ['src/index.js'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, PORT: String(PORT2), HINTS_RATE_LIMIT_GLOBAL: '2' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out2 = '';
  child2.stdout.on('data', (d) => { out2 += d; });
  child2.stderr.on('data', (d) => { out2 += d; });
  try {
    let up = false;
    for (let i = 0; i < 30 && !up; i++) {
      await sleep(500);
      try { up = (await fetch(`http://localhost:${PORT2}/manifest.json`)).ok; } catch {}
    }
    const codes = [];
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`http://localhost:${PORT2}/api/install-hints/2371a111-2222-4333-8444-5555666677aa`);
      codes.push(r.status);
    }
    t(codes.filter((c) => c === 200).length === 2 && codes.slice(2).every((c) => c === 429),
      `R14-21: HINTS_RATE_LIMIT_GLOBAL=2 → 2x200 then global 429s (got ${codes.join(',')})`);
    t(out2.includes('hints-global rate limit hit'), 'R14-21: the 429 names the hints-global tier');
  } catch (e) {
    fail++;
    console.log('  FAIL: R14-21 block threw:', String(e).slice(0, 200));
  } finally {
    try { child2.kill('SIGKILL'); } catch {}
  }
}

try { unlinkSync(LOG); } catch {}
console.log(`task356_wave4_fixtures: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
