// Task 476 unit floor — wyzie valid/invalid verdicts (the vidy builtin-relay
// law section was removed Task 570 with the vidy source)
// + the configure-UI speed pins. Pure units + source pins: no network.
import assert from 'assert';
import { createRequire } from 'module';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const require = createRequire(import.meta.url);

let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log(`  ✓ ${name}`); }
  catch (e) { fail++; console.log(`  ✗ ${name}\n    ${String(e?.message || e).slice(0, 300)}`); }
}

// ── ① wyzie verdict units (subtitleProviders.testSubKey) ────────────────────
const { testSubKey } = await import(join(ROOT, 'src/utils/subtitleProviders.js'));
const { TooManyRequestsError } = await import(join(ROOT, 'src/error/index.js'));

function mkFetcher(routes) {
  return {
    fetchWithTimeout: async (ctx, url, opts = {}) => {
      const u = String(url);
      for (const r of routes) {
        if (r.match(u)) {
          const out = typeof r.reply === 'function' ? await r.reply(opts, u) : r.reply;
          return { status: out.status ?? 200, headers: {}, data: out.body };
        }
      }
      return { status: 404, headers: {}, data: 'no route' };
    },
  };
}
const ctx = {};

await t('T476-W1 (Task 534 re-aim) wyzie EMPTY key → NO probe, plain No key provided like every provider', async () => {
  let probed = 0;
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: (o, u) => { probed++; return { status: 401, body: '{"code":401,"message":"API key required"}' }; } }]);
  const v = await testSubKey(f, ctx, 'wyzie', '');
  assert.equal(v.valid, false);
  assert.equal(v.message, 'No key provided', `empty wyzie box reads the plain contract — got ${v.message}`);
  assert.equal(probed, 0, 'the empty box never reaches upstream (Task 534 owner law)');
});
await t('T476-W1b (Task 534 re-aim) empty-key test is side-effect-free for wyzie (no network, no cooldown)', async () => {
  const mod = await import(join(ROOT, 'src/utils/subtitleProviders.js'));
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: { status: 401, body: '{}' } }]);
  await testSubKey(f, ctx, 'wyzie', '');
  const state = mod.authCooldownState ? mod.authCooldownState({ wyzie_api_key: 'k' }) : {};
  assert.ok(!state.wyzie, `wyzie cooldown must be unarmed, got ${JSON.stringify(state)}`);
});
await t('T476-W2 (Task 534 re-aim) wyzie empty key NEVER probes upstream (upstream 200 would be unreachable)', async () => {
  let probed = 0;
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: (o, u) => { probed++; return { status: 200, body: '[]' }; } }]);
  const v = await testSubKey(f, ctx, 'wyzie', '');
  assert.equal(v.valid, false);
  assert.equal(v.message, 'No key provided');
  assert.equal(probed, 0, 'no upstream call may fire for an empty wyzie box');
});
await t('T476-W3 (Task 534 re-aim) wyzie empty key + transport 429 → unreachable (no probe fires), plain contract', async () => {
  const f = { fetchWithTimeout: async () => { throw new TooManyRequestsError('https://sub.wyzie.io/search', 30); } };
  const v = await testSubKey(f, ctx, 'wyzie', '');
  assert.equal(v.valid, false);
  assert.equal(v.message, 'No key provided', 'the 429 transport path is never reached with an empty box');
});
await t('T476-W4 (Task 534 re-aim) wyzie empty key + upstream 5xx → unreachable, plain contract', async () => {
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: { status: 503, body: 'x' } }]);
  const v = await testSubKey(f, ctx, 'wyzie', '');
  assert.equal(v.message, 'No key provided');
});
await t('T476-W5 (Task 534 re-aim) ALL FIVE providers keep the exact empty-key law (No key provided, no probe)', async () => {
  let probed = 0;
  const f = mkFetcher([{ match: () => true, reply: (o, u) => { probed++; return { status: 200, body: '[]' }; } }]);
  for (const id of ['subsource', 'subdl', 'wyzie', 'jimaku', 'subsro']) {
    const v = await testSubKey(f, ctx, id, '');
    assert.equal(v.valid, false);
    assert.equal(v.message, 'No key provided');
  }
  assert.equal(probed, 0, 'no upstream call may fire for empty keys of any provider');
});
await t('T476-W6 wyzie bogus key → upstream 403 maps to auth Invalid (keyed path unchanged)', async () => {
  const f = mkFetcher([{ match: (u) => u.includes('key='), reply: { status: 403, body: '{"code":403,"message":"Invalid API key"}' } }]);
  const v = await testSubKey(f, ctx, 'wyzie', 'wyzie-BOGUS');
  assert.equal(v.valid, false);
  assert.equal(v.verdictClass, 'auth');
});

// ── ② route contract: ONE law for all five providers (Task 534) ─────────────
await t('T476-W7 (Task 534 re-aim) /api/subtitles/test-keys route probes a key only when PRESENT — no wyzie escape', () => {
  // Task 535 repair (pre-existing at HEAD, stash-proven): the Task-534 VERSION comment
  // QUOTES the retired escape while narrating its removal, and the naive substring check
  // matched the comment. Judge the CODE: strip line comments before the escape check.
  const src = readFileSync(join(ROOT, 'src/index.js'), 'utf8').replace(/\/\/.*$/mg, '');
  assert.ok(!/p\.id === 'wyzie'/.test(src), 'the Task-476 wyzie route escape is GONE (code, comments excluded)');
  assert.ok(/results\[p\.id\] = key \? await testSubKey/.test(src), 'route: key ⇒ probe, empty ⇒ No key provided');
});

// ── ③ vidy builtin-relay law REMOVED Task 570 — src/nuvio/vidy.cjs deleted
// with the source (user order, verified dead); the V1-V7 assertions rode
// the module. The cf-block/relay machinery lives only in git history.

// ── ④ configure-UI pins ─────────────────────────────────────────────────────
await t('T476-U1 (Task 534 re-aim) configure.js: the wyzie empty-box laws are RETIRED — one chip law for all five', () => {
  const src = readFileSync(join(ROOT, 'public/configure.js'), 'utf8');
  assert.ok(!src.includes('if (!value && id !== "wyzie")'), 'the Task-476 empty-wyzie auto-test escape is GONE (an empty box stays Optional)');
  assert.ok(!src.includes('|| p.id === "wyzie")'), 'the Task-476 chip escape is GONE (empty box never enters the verdict branch)');
  assert.ok(src.includes('https://store.wyzie.io/redeem'), 'Get key URL still points at the redeem page');
  assert.ok(src.includes(': ((subKeys?.[p.id] || "").trim())'), 'the chip gate keys on a PASTED key only');
});
await t('T476-U2 two-stage boot watchdog: 20s reassure → 45s error; crash signal stays at 20s', () => {
  const src = readFileSync(join(ROOT, 'public/configure.html'), 'utf8');
  assert.ok(src.includes('Still loading'), 'reassurance label present');
  assert.ok(/}, 20000\);/.test(src), 'stage 1 at 20s');
  assert.ok(/}, 25000\);/.test(src), 'stage 2 at +25s (45s total)');
  assert.ok(/emptyRoot && !splashVisible/.test(src), 'crash signal preserved');
});
await t('T476-U3 manifest logo is deploy-stable (LOGO_CACHE_V, not VERSION)', () => {
  const src = readFileSync(join(ROOT, 'src/index.js'), 'utf8');
  assert.ok(/const LOGO_CACHE_V = '1'/.test(src), 'constant present');
  assert.ok(/logo: `\$\{hostUrl\}\/public\/logo\.png\?v=\$\{LOGO_CACHE_V\}`/.test(src), 'manifest uses LOGO_CACHE_V');
  assert.ok(!/logo\.png\?v=\$\{VERSION\}/.test(src), 'per-deploy busting gone');
});

console.log(`\ntask476_unit: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
