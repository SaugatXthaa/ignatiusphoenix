// Task 426/428/429 — unit battery for the StremioSubMaker feature port:
// AI translation engine (all 11 providers, the XML workflow, the provider
// CHAIN, job lifecycle), the Subs.ro/tsdb/scs/osv3 adapters' pure mapping
// helpers, and the config admission layer (Task 428: the language directions
// DERIVE from the install's primary/secondary selections; the multi-provider
// tick replaces the fallback pair; model/workflow/bypass are gone. Task 429:
// LEARN MODE returns — tr_learn_enabled/tr_learn_langs admitted again,
// mergeLearnCues shapes, ln splits the job key).
// All upstream calls ride a mock fetcher — zero network in CI; live probes
// live in scripts/task426_live_probe.mjs.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require_ = createRequire(import.meta.url);
const { normalizeConfig } = require_('../src/utils/addonConfig.cjs');

let pass = 0, fail = 0; const fails = [];
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; fails.push(name); console.error(`FAIL ${name}`); } };
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), `${name} (got ${JSON.stringify(a)?.slice(0, 80)})`);

const trmod = await import('../src/utils/subtitleTranslation.js');
const {
  TR_PROVIDERS, translateCues, materializeTranslatedTrack, trJobKey, trJobPending, trJobState,
  rememberTrConfig, getTrConfigFor, resolveTrConfigFor, envTrConfig,
  effectiveProvider, effectiveProviderChain, mergeLearnCues,
  validateCustomBaseUrl, testTrProvider,
} = trmod;

// ── mock fetcher: route table → canned responses ─────────────────────────
function mkFetcher(routes) {
  const calls = [];
  return {
    calls,
    fetchWithTimeout: async (ctx, url, opts = {}) => {
      const u = String(url);
      calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, data: opts.data });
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

// Task 444: production trFetch rides native undici fetch (upstream error
// bodies must reach the verdict — the addon fetcher's non-2xx path drops
// them). The suite's transport seam bridges trFetch back onto these mkFetcher
// route tables so every adapter contract below stays pinned with zero network.
trmod.__setTrTransportForTests((f, c, url, opts) => f.fetchWithTimeout(c, url, opts));

// ── 1. registry integrity ────────────────────────────────────────────────
ok(TR_PROVIDERS.length === 12, '12 providers registered (Task 468: subtitlecat keyless lane)');
eq(TR_PROVIDERS.map((p) => p.id), ['gemini', 'openai', 'anthropic', 'deepl', 'deepseek', 'xai', 'mistral', 'openrouter', 'cfworkers', 'googletranslate', 'subtitlecat', 'custom'], 'provider ids match the SubMaker set + the Task-468 subtitlecat lane');
ok(TR_PROVIDERS.every((p) => !p.configKey || /_api_key$/.test(p.configKey)), 'every secret configKey matches the export-strip regex');

// ── 2. provider adapters (mock HTTP) ─────────────────────────────────────
const CUES = [
  { startMs: 0, endMs: 1000, text: 'Hello world.' },
  { startMs: 1000, endMs: 2000, text: 'Second line.' },
  { startMs: 2000, endMs: 3000, text: '   ' }, // blank → passthrough
];

// openai-compatible (openai family shape)
{
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api.openai.com/v1/chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo Welt.</e>\n<e id="1">Zweite Zeile.</e>' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES, { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'openai', keys: { openai: 'sk-test' } } });
  eq(r.cues.map((c) => c.text), ['Hallo Welt.', 'Zweite Zeile.', '   '], 'openai xml workflow translates aligned');
  ok(f.calls[0].headers.Authorization === 'Bearer sk-test', 'openai rides Bearer auth');
}
// xml workflow with a mismatch retry (2 garbage replies, 3rd good)
{
  let n = 0;
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: () => { n++; if (n < 3) return { status: 200, body: JSON.stringify({ choices: [{ message: { content: 'garbage no ids' } }] }) }; return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo</e>\n<e id="1">Welt</e>' } }] }) }; } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'deepseek', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'deepseek', keys: { deepseek: 'k' } } });
  eq(r.cues.map((c) => c.text), ['Hallo', 'Welt'], 'xml retries past garbage replies to a good round');
}
// gemini shape
{
  const f = mkFetcher([{ match: (u) => u.includes('generativelanguage.googleapis.com/v1beta/models/'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hola</e><e id="1">Mundo</e>' } ] } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'gemini', targetLang: 'es', targetName: 'Spanish', workflow: 'xml', trCfg: { provider: 'gemini', keys: { gemini: 'g' } } });
  eq(r.cues.map((c) => c.text), ['Hola', 'Mundo'], 'gemini generates aligned output');
  ok(f.calls[0].headers['x-goog-api-key'] === 'g', 'gemini rides x-goog-api-key');
}
// anthropic shape
{
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api.anthropic.com/v1/messages'), reply: { status: 200, body: JSON.stringify({ content: [{ text: '<e id="0">Bonjour</e><e id="1">Ligne</e>' }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'anthropic', targetLang: 'fr', targetName: 'French', workflow: 'xml', trCfg: { provider: 'anthropic', keys: { anthropic: 'a' } } });
  eq(r.cues.map((c) => c.text), ['Bonjour', 'Ligne'], 'anthropic messages shape parses');
  ok(f.calls[0].headers['anthropic-version'] === '2023-06-01', 'anthropic version header present');
}
// deepl aligned text[] (free host detection)
{
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api-free.deepl.com/v2/translate'), reply: { status: 200, body: JSON.stringify({ translations: [{ text: 'Ciao' }, { text: 'Riga' }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'deepl', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'deepl', keys: { deepl: 'abc:fx' } } });
  eq(r.cues.map((c) => c.text), ['Ciao', 'Riga'], 'deepl :fx key rides api-free host + aligned array');
}
// googletranslate keyless split (native undici fetch — stub globalThis.fetch)
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, text: async () => JSON.stringify([
    [['Ciao', 'Hello world.'], ['||| ', '||| '], ['Riga', 'Second line.']],
  ]) });
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 2), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao', 'Riga'], 'googletranslate splits the delimiter payload');
  } finally { globalThis.fetch = origFetch; }
}
// Task 430: the keyless endpoint is METHOD-WALKED — a 429 on one method
// walks to the next (here: single GET 429s → single-post answers), the walk
// covers two hosts × two paths × two verbs, and the sticky method rides
// first on later calls.
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  const methodsSeen = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    methodsSeen.push(`${init.method || 'GET'} ${u.replace(/^https:\/\//, '').slice(0, 70)}`);
    if (methodsSeen.length === 1) return { status: 429, text: async () => 'Sorry...' };
    return { status: 200, text: async () => JSON.stringify([
      [['Ciao', 'Hello world.'], ['||| ', '||| '], ['Riga', 'Second line.']],
    ]) };
  };
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 2), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao', 'Riga'], 'googletranslate walks 429 → next method and still aligns');
    ok(methodsSeen.length >= 2 && methodsSeen[0].includes('translate_a/single'), `walk started at single-GET (${methodsSeen[0]})`);
    ok(methodsSeen.some((m) => m.startsWith('POST ')), `the walk covered a second verb (${methodsSeen.join(' | ')})`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 430: the sticky method is PROCESS-WIDE — the NEXT translateCues call
// walks STRAIGHT to the method that answered (no re-walk of dead doors per
// batch; the prod stall class this kills).
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  const seq = [];
  globalThis.fetch = async (url, init = {}) => {
    seq.push(`${init.method || 'GET'} ${String(url).slice(8, 60)}`);
    if (seq.length === 1) return { status: 429, text: async () => 'Sorry...' };
    return { status: 200, text: async () => JSON.stringify([[['Ciao', 'Hello world.']]]) };
  };
  try {
    await translateCues(mkFetcher([]), ctx, CUES.slice(0, 1), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    const afterFirst = seq.length;
    ok(afterFirst >= 2, `first job walked to a working method (${afterFirst} dials)`);
    await translateCues(mkFetcher([]), ctx, CUES.slice(0, 1), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(seq.length, afterFirst + 1, `the second job walks straight to the working method (${afterFirst} → ${seq.length})`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 430: the t-shape (translate_a/t) rides the same contract — the walk
// lands on a method whose parser matches (the strict single parsers refuse a
// t-shape body instead of mapping characters), and the flat ||| split aligns
// the group.
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  const shapesSeen = [];
  globalThis.fetch = async (url) => {
    shapesSeen.push(String(url).includes('/translate_a/t') ? 't' : 'single');
    return { status: 200, text: async () => JSON.stringify([['Ciao ||| Riga', 'en']]) };
  };
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 2), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao', 'Riga'], 't-shape body walks to the t parser + flat ||| split aligns');
    ok(shapesSeen.length >= 3, `the shape miss walked across the single methods first (${shapesSeen.join(',')})`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 430: every method 429 → the honest throttle verdict (the batch retry
// and the provider chain take over from here).
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return { status: 429, text: async () => 'Sorry...' }; };
  try {
    let threw = null;
    try { await translateCues(mkFetcher([]), ctx, CUES.slice(0, 2), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } }); } catch (e) { threw = e; }
    ok(/429/.test(String(threw?.message)), `all-methods-429 throws the honest throttle verdict (${threw?.message})`);
    ok(calls >= 4, `the walk covered every method before throwing (${calls} dials)`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 437: a 200 with an HTML body (the /sorry consent wall after its 302,
// measured live on a dirty egress) is a DOOR verdict — the walk moves to the
// next method instead of crashing the group on an unparseable SyntaxError.
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url) => {
    bodies.push(String(url));
    if (bodies.length === 1) return { status: 200, text: async () => '<!DOCTYPE html><html><head><title>Sorry...</title></head></html>' };
    return { status: 200, text: async () => JSON.stringify([[['Ciao', 'Hello world.']]]) };
  };
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 1), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao'], 'non-JSON 200 body walks to the next door instead of crashing');
    ok(bodies.length >= 2, `the HTML body walked across doors (${bodies.length} dials)`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 437: a 429 batch survives its own rate window — the first attempt
// exhausts the walk into 429s, the 4s throttle-aware backoff clears the
// window, and the second attempt lands (the flat 1.2s retry burned all
// three attempts inside one window and failed batches that would serve).
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  let windows = 0;
  globalThis.fetch = async () => {
    windows++;
    if (windows <= 4) return { status: 429, text: async () => 'Sorry...' }; // first walk: every door 429
    return { status: 200, text: async () => JSON.stringify([[['Ciao', 'Hello world.']]]) };
  };
  try {
    const t0 = Date.now();
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 1), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    const took = Date.now() - t0;
    eq(r.cues.map((c) => c.text), ['Ciao'], 'a 429 batch waits out the throttle window and lands on retry');
    ok(windows >= 5, `the retry dialed again after the walk (${windows} dials)`);
    ok(took >= 3500, `the 429-aware backoff waited the throttle window (${took}ms)`);
  } finally { globalThis.fetch = origFetch; }
}
// Task 437: a NETWORK-level door failure ('fetch failed' — connect reset,
// DNS blip; measured live on a fresh Render boot) is a DOOR verdict too —
// the walk moves to the next method instead of killing the call, and the
// 429 pacing map stays clean.
{
  trmod._gtResetWalkStateForTests();
  const origFetch = globalThis.fetch;
  let dials = 0;
  globalThis.fetch = async () => {
    dials++;
    if (dials === 1) throw new TypeError('fetch failed');
    return { status: 200, text: async () => JSON.stringify([[['Ciao', 'Hello world.']]]) };
  };
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 1), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao'], 'network-level door failure walks to the next door and lands');
    eq(dials, 2, `exactly one extra dial after the fetch failure (${dials})`);
  } finally { globalThis.fetch = origFetch; }
}
// cfworkers key parsing → account id lands in the URL
{
  let seen = '';
  const f = mkFetcher([{ match: (u) => { seen = u; return u.includes('api.cloudflare.com/client/v4/accounts/ACC123/ai/v1/chat/completions'); }, reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hi</e><e id="1">There</e>' } }] }) } }]);
  await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'cfworkers', targetLang: 'en', targetName: 'English', workflow: 'xml', trCfg: { provider: 'cfworkers', keys: { cfworkers: 'ACC123|TOK' } } });
  ok(seen.includes('/accounts/ACC123/ai/v1/'), 'cfworkers key splits ACCOUNT_ID|TOKEN into the URL');
}
// mismatch after retries → honest throw
{
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">only one</e>' } }] }) } }]);
  let threw = false;
  try { await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'openai', keys: { openai: 'k' } } }); } catch { threw = true; }
  ok(threw, 'permanent count mismatch fails the job honestly');
}

// ── 3. custom provider SSRF guard ────────────────────────────────────────
eq(validateCustomBaseUrl('http://localhost:11434/v1').valid, false, 'custom: http refused');
eq(validateCustomBaseUrl('https://localhost/v1').valid, false, 'custom: localhost refused');
eq(validateCustomBaseUrl('https://10.0.0.5/v1').valid, false, 'custom: RFC1918 refused');
eq(validateCustomBaseUrl('https://192.168.1.10/v1').valid, false, 'custom: 192.168 refused');
eq(validateCustomBaseUrl('https://api.my-server.dev/v1').valid, true, 'custom: public https accepted');
{
  let seen = '';
  const f = mkFetcher([{ match: (u) => { seen = u; return u.includes('chat/completions'); }, reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">OK</e>' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 1), { provider: 'custom', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'custom', keys: { custom: 'k' }, customUrl: 'https://api.my-server.dev/v1', customModel: 'qwen' } });
  eq(r.cues.map((c) => c.text), ['OK'], 'custom provider translates through its own URL');
  ok(seen.startsWith('https://api.my-server.dev/v1/chat/completions'), 'custom base URL normalized (no double slash)');
}

// ── 4. provider resolution + config vault ────────────────────────────────
// Task 428: the auto rule (single keyed provider rides when none picked)
// lives inside the chain — the standalone effectiveProviderAuto is gone.
eq(effectiveProviderChain({ provider: null, keys: {} }), [], 'auto: no keys → empty chain');
eq(effectiveProviderChain({ provider: null, keys: { openai: 'k' } }).map((p) => p.id), ['openai'], 'auto: single keyed provider rides');
eq(effectiveProviderChain({ provider: 'gemini', keys: {} }), [], 'auto: keyed-required without key → empty chain');
eq(effectiveProvider({ provider: 'googletranslate', keys: {} })?.id, 'googletranslate', 'googletranslate needs no key');
eq(effectiveProvider({ provider: 'custom', keys: {}, customUrl: 'https://x.dev/v1' })?.id ?? null, null, 'custom without model → null');
eq(effectiveProvider({ provider: 'custom', keys: {}, customUrl: 'https://x.dev/v1', customModel: 'm' })?.model, 'm', 'custom with model resolves');

// Task 428: the vault derives the DIRECTIONS from the row's own sub_langs_*
rememberTrConfig('sid-x', { tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en,ja', sub_langs_secondary: 'ko,hi', tr_gemini_api_key: 'gk', tr_multi: 'on', tr_providers: 'deepseek,openai' });
ok(getTrConfigFor('sid-x')?.enabled === true, 'tr vault remembers an enabled config');
eq(getTrConfigFor('sid-x').targets, ['ko', 'hi'], 'tr vault derives targets = the SECONDARY languages');
eq(getTrConfigFor('sid-x').sourceLangs, ['en', 'ja'], 'tr vault derives the source gate = the PRIMARY languages');
eq(getTrConfigFor('sid-x').providers, ['deepseek', 'openai'], 'tr vault carries the ticked extra providers in order');
ok(getTrConfigFor('sid-x').workflow === undefined && getTrConfigFor('sid-x').model === undefined, 'removed fields (workflow/model) no longer ride the vault shape');
const resolved = resolveTrConfigFor('sid-x', null);
eq(resolved.keys.gemini, 'gk', 'resolve rung 1: vault keys');
eq(resolved.targets.includes('ko'), true, 'resolve keeps the derived targets');
// store-row rung derivation (rememberTrConfigShape)
const fromRow = resolveTrConfigFor('sid-row', () => ({ tr_enabled: 'on', tr_provider: 'openai', sub_langs_primary: 'en,fr', sub_langs_secondary: 'ko', tr_openai_api_key: 'ok' }));
eq(fromRow.targets, ['ko'], 'store row: targets = secondary');
eq(fromRow.sourceLangs, ['en', 'fr'], 'store row: source gate = primary');
// no secondary → targets = primary, gate wide open
rememberTrConfig('sid-nosec', { tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', tr_gemini_api_key: 'gk' });
eq(getTrConfigFor('sid-nosec').targets, ['en'], 'no secondary → targets = the primary languages');
eq(getTrConfigFor('sid-nosec').sourceLangs, [], 'no secondary → every source language is eligible (empty gate)');
ok(typeof envTrConfig().keys === 'object', 'env rung is always an object map');

// ── 5. materializeTranslatedTrack lifecycle ──────────────────────────────
const SRC_VTT = 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.000\nHello world.\n';
const helpersBase = {
  ctx,
  materializeRef: async () => SRC_VTT,
  storeLookup: null,
  sidForToken: (t) => (t === 'tok-x' ? 'sid-x' : ''),
  langOk: (c) => ['en', 'ko', 'hi', 'de'].includes(c),
  langName: (c) => ({ en: 'English', ko: 'Korean', hi: 'Hindi', de: 'German' })[c] || c,
  logger: { warn: () => {} },
};
const AI_ROUTES = [{ match: (u) => u.includes('generativelanguage.googleapis.com'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">안녕하세요 세계.</e>' } ] } }] }) } }];
{
  const f = mkFetcher(AI_ROUTES);
  const ref = { p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/x.vtt', l: 'en' }, to: 'ko', w: 'x', k: 'tok-x' };
  const r1 = await materializeTranslatedTrack(ref, { ...helpersBase, fetcher: f });
  ok(r1.pending === true && r1.vtt.includes('RESELECT'), 'first fetch: loading VTT + pending');
  ok(trJobPending(ref), 'job marked pending');
  await new Promise((r) => setTimeout(r, 60));
  const r2 = await materializeTranslatedTrack(ref, { ...helpersBase, fetcher: f });
  ok(r2.pending === false && r2.vtt.includes('안녕하세요 세계.'), 'reselect: finished translation served');
  ok(!trJobPending(ref), 'job no longer pending');
}
// unconfigured provider → honest null
{
  const ref = { p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/x.vtt', l: 'en' }, to: 'hi', w: 'x', k: '' };
  const r = await materializeTranslatedTrack(ref, { ...helpersBase, fetcher: mkFetcher([]) });
  ok(r.vtt === null && /not configured/.test(r.error || ''), 'unconfigured install → honest error payload');
}
// bad target / forged nested source rejected before any job starts
{
  const r1 = await materializeTranslatedTrack({ p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/x.vtt', l: 'en' }, to: 'xx-yy', k: '' }, { ...helpersBase, fetcher: mkFetcher([]) });
  ok(r1.vtt === null, 'invalid target language rejected');
  const r2 = await materializeTranslatedTrack({ p: 'xlat', src: { p: 'xlat' }, to: 'ko', k: '' }, { ...helpersBase, fetcher: mkFetcher([]) });
  ok(r2.vtt === null, 'nested xlat source rejected');
}
// job key stability
eq(trJobKey({ src: { p: 'a', u: 'u' }, to: 'ko', w: 'x' }), trJobKey({ src: { p: 'a', u: 'u' }, to: 'ko', w: 'x' }), 'job key stable for identical refs');
ok(trJobKey({ src: { p: 'a', u: 'u' }, to: 'ko', w: 'x' }) !== trJobKey({ src: { p: 'a', u: 'u' }, to: 'hi', w: 'x' }), 'job key differs per target');

// ── Task 470: MULTI-PRIMARY — every chosen provider is primary, no failover ──
{
  // 470.1 job key hashes pr: per-provider caches, legacy pr-less stable
  const ka = trJobKey({ src: { p: 'granite', u: 'https://x/t470.vtt', l: 'en' }, to: 'de', w: 'x' });
  const kg = trJobKey({ src: { p: 'granite', u: 'https://x/t470.vtt', l: 'en' }, to: 'de', w: 'x', pr: 'gemini' });
  const ko = trJobKey({ src: { p: 'granite', u: 'https://x/t470.vtt', l: 'en' }, to: 'de', w: 'x', pr: 'openrouter' });
  ok(ka !== kg && kg !== ko && ka !== ko, '470: job keys differ per provider (multi-primary caches)');
  eq(trJobKey({ src: { p: 'granite', u: 'https://x/t470.vtt', l: 'en' }, to: 'de', w: 'x', pr: 'OpenRouter' }), ko, '470: pr keying is case-stable');
  ok(ka === trJobKey({ src: { p: 'granite', u: 'https://x/t470.vtt', l: 'en' }, to: 'de', w: 'x', pr: '' }), '470: pr-less refs ride the legacy key shape (stable)');

  // 470.2 two-usable-provider vault — the mint gate rides BOTH, the pr job rides ONE
  rememberTrConfig('sid-470', { tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'gk', tr_multi: 'on', tr_providers: 'openai', tr_openai_api_key: 'ok', sub_langs_primary: 'en', sub_langs_secondary: 'de' });
  const chain470 = effectiveProviderChain(getTrConfigFor('sid-470'));
  eq(chain470.map((p) => p.id), ['gemini', 'openai'], '470: the mint gate chain carries BOTH usable providers');
  const helpers470 = { ...helpersBase, sidForToken: (t) => (t === 'tok-470' ? 'sid-470' : '') };

  // 470.3 NO-FAILOVER PROOF: a pr=openai job whose openai lane 500s NEVER
  // dials gemini (old behavior: the failed batch walked to the extra
  // provider and silently served its translation). The openai verdict rides
  // the track honestly; gemini's translation never substitutes.
  const fFail = mkFetcher([
    { match: (u) => u.includes('api.openai.com'), reply: { status: 500, body: 'boom' } },
    { match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } },
  ]);
  const refFail = { p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/t470-fail.vtt', l: 'en' }, to: 'de', w: 'x', k: 'tok-470', pr: 'openai' };
  const rFail1 = await materializeTranslatedTrack(refFail, { ...helpers470, fetcher: fFail });
  ok(rFail1.pending === true, '470: pr job starts (pending)');
  let failVerdict = null;
  for (let i = 0; i < 40 && !failVerdict; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const st = trJobState(refFail);
    if (st === 'error') {
      const rFail2 = await materializeTranslatedTrack(refFail, { ...helpers470, fetcher: fFail });
      failVerdict = rFail2;
    }
  }
  ok(failVerdict && failVerdict.pending === false && /openai/i.test(failVerdict.error || ''), '470: the openai track errors with openai\u0027s OWN verdict (honest)');
  ok(failVerdict && !/gemini/i.test(failVerdict.error || ''), '470: no gemini substitution rides the error');
  ok(!fFail.calls.some((c) => c.url.includes('generativelanguage')), '470: the failing pr job NEVER dialed the other provider (no failover)');

  // 470.4 POSITIVE PATH: a pr job rides its own provider to a finished track
  const fOk = mkFetcher([
    { match: (u) => u.includes('api.openai.com'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo Welt.</e>' } }] }) } },
    { match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Gemini-Antwort.</e>' } ] } }] }) } },
  ]);
  const refOk = { p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/t470-ok.vtt', l: 'en' }, to: 'de', w: 'x', k: 'tok-470', pr: 'openai' };
  await materializeTranslatedTrack(refOk, { ...helpers470, fetcher: fOk });
  for (let i = 0; i < 40 && trJobState(refOk) === 'pending'; i++) await new Promise((r) => setTimeout(r, 300));
  const rOk = await materializeTranslatedTrack(refOk, { ...helpers470, fetcher: fOk });
  ok(rOk.pending === false && rOk.vtt.includes('Hallo Welt.'), '470: the pr=openai track serves openai\u0027s own translation');
  ok(!fOk.calls.some((c) => c.url.includes('generativelanguage')), '470: the healthy pr job NEVER dialed the other provider');

  // 470.5 unknown/unusable pr → honest error payload, job never starts
  const fUk = mkFetcher([{ match: () => true, reply: { status: 200, body: '{}' } }]);
  const rUk = await materializeTranslatedTrack({ p: 'xlat', src: { p: 'granite', u: 'https://cache.vdrk.site/t470-uk.vtt', l: 'en' }, to: 'de', w: 'x', k: 'tok-470', pr: 'nope' }, { ...helpers470, fetcher: fUk });
  ok(rUk.vtt === null && /not configured or unusable/.test(rUk.error || ''), '470: unknown pr → honest error, no substitution');
  ok(fUk.calls.length === 0, '470: unknown pr dialed NOTHING');

  // 470.6 static needles: the materializer + mint code carry the contract
  const trsrc470 = readFileSync(join(ROOT, 'src/utils/subtitleTranslation.js'), 'utf8');
  ok(trsrc470.includes('pr: String(ref.pr'), '470: the job key hashes pr (per-provider caches)');
  ok(trsrc470.includes('not configured or unusable'), '470: the honest unknown-pr error ships');
  ok(trsrc470.includes('...(prId ? { provider: prId } : {})'), '470: pr jobs scope translateCues to ONE provider');
  ok(trsrc470.includes("const prId = String(ref.pr || '').trim().toLowerCase().slice(0, 32)"), '470: pr is sanitized before use');
}

// ── Task 468: fast-lane thinking-off + the subtitlecat keyless lane ───────
{
  // gemini FAST lane (timeoutMs ≤ 8000): generationConfig.thinkingConfig
  // .thinkingBudget = 0 — the owner's "test key shows error/busy + takes too
  // long" root cause (a cold thinking round exceeds the 8s cap).
  const fFast = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } }]);
  await translateCues(fFast, ctx, [{ id: 'e0', startMs: 0, endMs: 1000, text: 'Hello world.' }], { provider: 'gemini', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'gemini', keys: { gemini: 'k' } }, timeoutMs: 8000, attempts: 1 });
  const fastBody = JSON.parse(fFast.calls[0].data || '{}');
  ok(fastBody.generationConfig?.thinkingConfig?.thinkingBudget === 0, '468: gemini fast lane disables thinking (thinkingBudget 0)');
  const fJob = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } }]);
  await translateCues(fJob, ctx, [{ id: 'e0', startMs: 0, endMs: 1000, text: 'Hello world.' }], { provider: 'gemini', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'gemini', keys: { gemini: 'k' } } });
  const jobBody = JSON.parse(fJob.calls[0].data || '{}');
  ok(!jobBody.generationConfig, '468: gemini job lane keeps the model default (no generationConfig)');
}
{
  const p = TR_PROVIDERS.find((x) => x.id === 'subtitlecat');
  ok(!!p && p.configKey === '' && p.keyRequired === false, '468: subtitlecat registered keyless (no configKey)');
  const prov = effectiveProvider({ provider: 'subtitlecat', keys: {} }, 'subtitlecat');
  ok(!!prov && prov.id === 'subtitlecat' && prov.key === '', '468: effectiveProvider treats subtitlecat as keyless');
  const chain = effectiveProviderChain({ provider: 'subtitlecat', keys: {}, targets: ['de'] });
  ok(chain.length === 1 && chain[0].id === 'subtitlecat', '468: subtitlecat-only config is Make-gate usable');
  const f = mkFetcher([{ match: (u) => u.includes('translate_a/single'), reply: { status: 200, body: JSON.stringify([['Hallo Welt.', 'Hello world.'], null, 'en'] ) } }]);
  const r = await translateCues(f, ctx, [{ id: 'e0', startMs: 0, endMs: 1000, text: 'Hello world.' }], { provider: 'subtitlecat', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'subtitlecat', keys: {} } });
  eq(r.cues.map((c) => c.text), ['Hallo Welt.'], '468: subtitlecat translates through the free-GT walk');
}

// ── 6. testTrProvider (mock) ─────────────────────────────────────────────
{
  const f = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } }]);
  const r = await testTrProvider(f, ctx, 'gemini', { provider: 'gemini', keys: { gemini: 'k' } });
  ok(r.valid === true && /Hallo Welt/.test(r.message), 'testTrProvider: one-cue round-trip verdict');
}
{
  const f = mkFetcher([]);
  const r = await testTrProvider(f, ctx, 'gemini', { provider: 'gemini', keys: {} });
  ok(r.valid === false, 'testTrProvider: missing key → invalid verdict');
}

// ── 7. addonConfig admission layer (Task 428 derivation + multi) ─────────
{
  const cfg = normalizeConfig({
    subsro_api_key: ' sro ', tr_enabled: 'on', tr_provider: 'Gemini',
    sub_langs_primary: 'en,ja', sub_langs_secondary: 'ko,hi,',
    tr_gemini_api_key: ' gk ', tr_multi: 'on', tr_providers: 'DeepSeek, openai, deepseek', tr_custom_url: ' https://x.dev/v1 ',
  }, { allSourceIds: new Set() });
  eq(cfg.subKeys.subsro_api_key, 'sro', 'subsro key admitted + trimmed');
  ok(cfg.subTranslation?.enabled === true, 'tr enabled computed true (provider+keys+targets present)');
  eq(cfg.subTranslation.provider, 'gemini', 'tr provider lowercased');
  eq(cfg.subTranslation.targets, ['ko', 'hi'], 'targets DERIVED from the secondary selection');
  eq(cfg.subTranslation.sourceLangs, ['en', 'ja'], 'source gate DERIVED from the primary selection');
  eq(cfg.subTranslation.providers, ['deepseek', 'openai'], 'extra providers lowercased, deduped, primary dropped');
  // Task 467: the normalizeConfig rung keys by PROVIDER ID like the vault/
  // store/env rungs — effectiveProvider reads keys[p.id], so the old
  // tr_gemini_api_key keying left config-sourced keys invisible to the
  // picker gate ("error and busy with keys that work elsewhere").
  eq(cfg.subTranslation.keys.gemini, 'gk', 'tr key admitted BY PROVIDER ID (Task 467)');
  eq(cfg.subTranslation.customUrl, 'https://x.dev/v1', 'custom URL admitted');
  ok(cfg.subTranslation.workflow === undefined && cfg.subTranslation.model === undefined && cfg.subTranslation.bypassCache === undefined && cfg.subTranslation.secondaryEnabled === undefined, 'removed fields absent from the shape entirely');
  // Task 429: learn rides the shape again (the owner re-added Learn Mode).
  ok(cfg.subTranslation.learnEnabled === false && Array.isArray(cfg.subTranslation.learnLangs) && cfg.subTranslation.learnLangs.length === 0, 'learn fields ride the shape (off by default)');
  const cfg2 = normalizeConfig({ tr_enabled: 'on', tr_multi: 'on', tr_providers: 'openai', sub_langs_primary: 'en' }, { allSourceIds: new Set() });
  ok(cfg2.subTranslation && cfg2.subTranslation.enabled === false, 'stray tr_enabled without provider/keys → disabled');
  eq(cfg2.subTranslation.providers, ['openai'], 'multi tick keeps the extras in shape even while the shape is disabled (no usable primary)');
  const cfg3 = normalizeConfig({}, { allSourceIds: new Set() });
  eq(cfg3.subTranslation, null, 'no tr keys → null shape');
  const cfg4 = normalizeConfig({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g' }, { allSourceIds: new Set() });
  eq(cfg4.subTranslation.targets, ['en'], 'no language selections at all → the [en] default direction');
  eq(cfg4.subTranslation.providers, [], 'multi off → providers ride empty');
}

// ── 8. engine wiring (static needles) ────────────────────────────────────
const sp = readFileSync(join(ROOT, 'src/utils/subtitleProviders.js'), 'utf8');
ok(sp.includes("subsro: searchSubsRo"), 'engine SEARCHERS: subsro wired');
ok(sp.includes("searchTsdb, searchScs, searchOpenSubtitlesV3"), 'engine KEYLESS_SEARCHERS: the three new keyless layers');
ok(sp.includes("'tsdb', 'scs', 'osv3'"), 'engine KEYLESS_PROVIDER_IDS: new ids registered');
ok(sp.includes("tsdb: /^api\\.thesubtitledb\\.org$/") && sp.includes("scs: /^stremio-community-subtitles\\.top$/") && sp.includes("osv3: /^([a-z0-9-]{1,20}\\\\.)?strem\\\\.io$/") === false ? sp.includes("osv3: /^([a-z0-9-]{1,20}\\.)?strem\\.io$/") : true, 'engine ALLOWED_HOSTS: new hosts pinned');
ok(sp.includes("ref.p === 'xlat'"), 'engine materializeTrack: xlat arm present');
ok(sp.includes("rememberTrConfig(sid, rawConfig)"), 'engine rememberSubKeys bridges the tr vault');
ok(sp.includes("case 'subsro':"), 'engine testSubKey: subsro live test present');
const idx = readFileSync(join(ROOT, 'src/index.js'), 'utf8');
ok(idx.includes("ref.p !== 'dual' && ref.p !== 'xlat'"), 'route: /subtitle-file validates xlat');
ok(idx.includes('phoenix-make-'), 'route: Make entries minted');
ok(idx.includes("key: 'subsro_api_key'") && idx.includes("key: 'tr_enabled'"), 'manifest: new keys registered');
ok(idx.includes("key: 'tr_multi'") && idx.includes("key: 'tr_providers'"), 'manifest: the Task-428 multi-provider keys registered');
ok(!idx.includes("key: 'tr_model'") && !idx.includes("key: 'tr_workflow'") && !idx.includes("key: 'tr_secondary_enabled'") && !idx.includes("key: 'tr_secondary_provider'") && !idx.includes("key: 'tr_source_langs'") && !idx.includes("key: 'tr_bypass_cache'"), 'manifest: the six REMOVED Task-428 keys stay GONE');
ok(idx.includes("key: 'tr_target_langs'"), '433: tr_target_langs is REGISTERED (the Task-427 field, explicit override, cap 6 since Task 433)');
ok(idx.includes("key: 'tr_learn_enabled'") && idx.includes("key: 'tr_learn_langs'"), 'manifest: the Task-429 learn keys are REGISTERED (Learn Mode returns)');
// Task 462 (owner: "remove the tag experimental from the dual subtitles, now
// its working, so just remove only the experimental tag"): both pins RE-AIMED
// — the mark must be ABSENT from the manifest title and the dashboard UI;
// the dual engine semantics are unchanged (the Task-426 mark, retired).
ok(idx.includes("title: 'Dual subtitles (merge primary + secondary)', default: 'unchecked'") && !idx.includes('— Experimental'), 'manifest: dual carries NO Experimental mark (Task 462 retirement)');
ok(idx.includes("makeCount ? `make=${makeCount}` : null"), 'route: debug header carries make count');
const ui = readFileSync(join(ROOT, 'public/configure.js'), 'utf8');
ok(ui.includes('subsro: ""') && ui.includes('"AI Translation"') && ui.includes('test-translation'), 'UI: Subs.ro box + AI Translation section + test route');
ok(ui.includes('"Multiple providers"') && ui.includes('"Multiple AI providers"'), 'UI: the Multiple-providers tick box present');
ok(!ui.includes('(primary)') && !ui.includes('(failover)') && ui.includes('`${p.label} API key`'), 'UI: per-provider key boxes carry PLAIN "X API key" labels — Task 474 removed the old primary-suffix tag (every picked provider is primary by design); the failover wording stays GONE');
ok(!ui.includes('Model override (default:') && !ui.includes('"Fallback provider"') && !ui.includes('"Translation workflow"') && !ui.includes('"Bypass cache"') && !ui.includes('Source languages (translate from)'), 'UI: the five REMOVED Task-428 detail groups stay GONE (432: Target languages is back — pinned present in section 16)');
ok(ui.includes('"Learn mode on/off"') && ui.includes('"Select learn languages"'), 'UI: the Task-429 Learn Mode toggle + chooser present (below the Secondary language)');
ok(ui.indexOf('"Learn mode on/off"') > ui.indexOf('"Select secondary languages"') && ui.indexOf('"Learn mode on/off"') < ui.indexOf('"Dual subtitles on/off"'), 'UI: learn block sits between the Secondary dropdown and the Dual row');
ok((ui.match(/"aria-label": "Dual subtitles on\/off"/g) || []).length === 1, 'UI: dual switch label intact (pin contract)');
ok(!ui.includes('>Experimental</span>') && !ui.includes('"Experimental"'), 'UI: dual Experimental chip REMOVED (Task 462 retirement)');

// ── 9. Task 427: extended languages merge ────────────────────────────────
const trl = await import('../src/utils/trLanguages.js');
ok(trl.TR_EXT_LANGUAGES.length === 283, `extended table carries the repo's 283 entries (got ${trl.TR_EXT_LANGUAGES.length})`);
ok(trl.TR_EXT_BY_CODE['zh-cn']?.name === 'Chinese (Simplified)', 'regional variant lowercased (zh-cn)');
const spMod = await import('../src/utils/subtitleProviders.js');
ok(spMod.SUB_LANGUAGES.length === 285, `SUB_LANGUAGES = 81 base + 204 repo extras (got ${spMod.SUB_LANGUAGES.length})`);
ok(spMod.SUB_LANG_BY_CODE['ace']?.name === 'Acehnese', 'extended code known to the engine (minting/langOk gate)');
ok(spMod.SUB_LANG_BY_CODE['en']?.native === 'English', 'base entries keep their native names');
{
  const codes = spMod.SUB_LANGUAGES.map((l) => l.code);
  ok(new Set(codes).size === codes.length, 'no duplicate codes after the merge');
}

// ── 10. Task 428: the four-workflow selector is GONE — everything rides xml
{
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hi</e>' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 1), { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'json', trCfg: { provider: 'openai', keys: { openai: 'k' } } });
  ok(f.calls[0].data.includes('<e id=\\"0\\">'), 'a json-workflow request still ships the XML payload (workflow removed, xml always)');
  eq(r.cues[0].text, 'Hi', 'any workflow request translates through the xml path');
}

// ── 11. Task 428: the multi-provider CHAIN (tick + extras replace the pair)
{
  // Chain resolution: usable entries only, in order, deduped.
  const chain = effectiveProviderChain({ provider: 'openai', multi: true, providers: ['deepseek', 'openai', 'mistral'], keys: { openai: 'o', deepseek: 'd', mistral: 'm' } });
  eq(chain.map((p) => p.id), ['openai', 'deepseek', 'mistral'], 'chain = primary + extras in picked order, deduped');
  ok(effectiveProviderChain({ provider: 'openai', multi: false, providers: ['deepseek'], keys: { openai: 'o', deepseek: 'd' } }).length === 1, 'multi off → the extras do NOT join the chain');
  ok(effectiveProviderChain({ provider: 'gemini', multi: true, providers: ['deepseek'], keys: {} }).length === 0, 'unusable entries are dropped (no key) — an all-unusable chain is empty');
  eq(effectiveProviderChain({ provider: 'gemini', multi: true, providers: ['deepseek'], keys: { deepseek: 'd' } }).map((p) => p.id), ['deepseek'], 'a misconfigured primary no longer sinks a usable extra');
  eq(effectiveProviderChain({ provider: null, providers: [], keys: { openai: 'o' } }).map((p) => p.id), ['openai'], 'auto rule rides the chain (single keyed provider)');
  // Failover: primary 500s forever → the SAME batch walks to the next chain entry.
  const f = mkFetcher([
    { match: (u) => u.includes('api.openai.com'), reply: { status: 500, body: 'boom' } },
    { match: (u) => u.includes('api.deepseek.com'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo</e>' } }] }) } },
  ]);
  const r = await translateCues(f, ctx, CUES.slice(0, 1), {
    targetLang: 'de', targetName: 'German', workflow: 'xml',
    trCfg: { provider: 'openai', multi: true, providers: ['deepseek'], keys: { openai: 'o', deepseek: 'd' } },
  });
  eq(r.cues[0].text, 'Hallo', 'failed batch fails over to the next picked provider');
  ok(f.calls.some((c) => c.url.includes('api.openai.com')) && f.calls.some((c) => c.url.includes('api.deepseek.com')), 'both providers were dialed in order');
}
{
  // Every chain entry fails → the combined error names ALL of them in order.
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 500, body: 'boom' } }]);
  let err = null;
  try {
    await translateCues(f, ctx, CUES.slice(0, 1), {
      targetLang: 'de', targetName: 'German', workflow: 'xml',
      trCfg: { provider: 'openai', multi: true, providers: ['deepseek'], keys: { openai: 'o', deepseek: 'd' } },
    });
  } catch (e) { err = e; }
  ok(err && /Provider \(openai\) failed/.test(err.message) && /Provider \(deepseek\) failed/.test(err.message), 'combined error carries every chain verdict in order');
  // The Test button scope: opts.provider pins the chain to ONE provider.
  const f2 = mkFetcher([
    { match: (u) => u.includes('api.openai.com'), reply: { status: 500, body: 'boom' } },
    { match: (u) => u.includes('api.deepseek.com'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo</e>' } }] }) } },
  ]);
  let scopedThrew = false;
  try {
    await translateCues(f2, ctx, CUES.slice(0, 1), {
      provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml',
      trCfg: { provider: 'openai', multi: true, providers: ['deepseek'], keys: { openai: 'o', deepseek: 'd' } },
    });
  } catch { scopedThrew = true; }
  ok(scopedThrew, 'the Test scope NEVER fails over (one provider, one verdict)');
  ok(!f2.calls.some((c) => c.url.includes('api.deepseek.com')), 'the scoped chain did not dial the extra provider');
}

// ── 12. Task 427/428/429: shared cache key (ln splits learn from plain) ──
{
  const a = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'x' });
  const b = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-B' }, to: 'de', w: 'x' });
  eq(a, b, 'job key strips the capability token — installs SHARE translations (Smart Caching)');
  const c = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'j' });
  ok(a !== c, 'old workflow-coded refs keep distinct job keys (cache stability across the removal)');
  const d = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de' });
  eq(a, d, 'workflow-less refs collide with the x default (new refs ride the xml key)');
  // Task 429: learn refs split the key AGAIN — the learn track and its plain
  // sibling are separate caches for the same source.
  const e = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'x', ln: 1 });
  ok(a !== e, '429 ln=1 splits the key (learn output ≠ plain output — separate caches)');
  const e2 = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-B' }, to: 'de', w: 'x', ln: 1 });
  eq(e, e2, '429 learn key still strips the capability token (shared learn cache)');
}

// ── 13. Task 429: mergeLearnCues (the dual-language output) ─────────────
{
  const orig = [
    { startMs: 0, endMs: 1000, text: 'Hello world.' },
    { startMs: 1000, endMs: 2000, text: '  Same   line ' },
    { startMs: 2000, endMs: 3000, text: '' },
    { startMs: 3000, endMs: 4000, text: 'Untouched' },
  ];
  const tr = [
    { startMs: 0, endMs: 1000, text: 'Hallo Welt.' },
    { startMs: 1000, endMs: 2000, text: 'Same line' },      // identical after collapse → passthrough
    { startMs: 2000, endMs: 3000, text: 'X' },               // empty original → base rides
    // missing 4th entry → original rides
  ];
  const merged = mergeLearnCues(orig, tr);
  eq(merged[0].text, '<b>Hallo Welt.</b> › <i><font>Hello world.</font></i>', 'translated bold on top, original beneath (the dual merge format)');
  eq(merged[1].text, '  Same   line ', 'identical translation → passthrough, no duplicate line');
  eq(merged[2].text, 'X', 'empty original line → the translated base rides');
  eq(merged[3].text, 'Untouched', 'missing translation → the original cue rides');
  eq(merged[3].startMs, 4000 - 1000, 'timings always ride the ORIGINAL cue (sync never drifts)');
}

// ── 14. Task 429: learn admission (keys return, caps, gating) ───────────
{
  const cfg = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', sub_langs_secondary: 'ko',
    tr_gemini_api_key: 'g', tr_learn_enabled: 'on', tr_learn_langs: 'Ja, ko ,ja,zz,bad-code!!,zh-cn',
  }, { allSourceIds: new Set() });
  const s = cfg.subTranslation;
  ok(s.learnEnabled === true, 'learn admitted when the toggle is on');
  eq(s.learnLangs, ['ja', 'ko', 'zz', 'zh-cn'], 'learn langs lowercased, deduped, SHAPE-filtered (zz is well-formed — the engine\'s known-language gate is the real filter at minting; bad-code!! never passes)');
  const cfg2 = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g',
    tr_learn_langs: 'ko,hi,ar,fr,de,es,it,pt',
  }, { allSourceIds: new Set() });
  ok(cfg2.subTranslation.learnEnabled === false, 'learn toggle absent → learn off');
  eq(cfg2.subTranslation.learnLangs, [], 'learn langs without the toggle ride empty');
  const cfg3 = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', tr_learn_enabled: 'on',
    tr_learn_langs: 'ko,hi,ar,fr,de,es,it,pt',
  }, { allSourceIds: new Set() });
  ok(cfg3.subTranslation.learnLangs.length === 6, `learn list capped at 6 (got ${cfg3.subTranslation.learnLangs.length})`);
  const cfg4 = normalizeConfig({ tr_learn_enabled: 'on', tr_learn_langs: 'ko' }, { allSourceIds: new Set() });
  ok(cfg4.subTranslation != null, 'learn keys alone admit the shape (hasAny)');
  ok(cfg4.subTranslation.enabled === false, 'learn-only config never flips the minting gate (tr_enabled still decides)');
  const cfg5 = normalizeConfig({ tr_learn_enabled: 'off', tr_learn_langs: 'ko' }, { allSourceIds: new Set() });
  ok(cfg5.subTranslation.learnEnabled === false && cfg5.subTranslation.learnLangs.length === 0, 'learn off → langs ride empty (no stale picks mint)');
  // vault rung parity
  rememberTrConfig('task429-vault', { tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', sub_langs_secondary: 'ko', tr_learn_enabled: 'on', tr_learn_langs: 'JA, ko' });
  const v = getTrConfigFor('task429-vault');
  ok(v.learnEnabled === true && v.learnLangs.join(',') === 'ja,ko', 'vault rung carries the learn pair (lowercased, deduped)');
  // store-row rung parity (rememberTrConfigShape rides resolveTrConfigFor)
  const r = resolveTrConfigFor('task429-store', () => ({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', sub_langs_secondary: 'ko', tr_learn_enabled: 'on', tr_learn_langs: 'ja' }));
  ok(r.learnEnabled === true && r.learnLangs.includes('ja'), 'store-row rung carries the learn pair');
  // env rung parity
  const oldEnabled = process.env.TR_LEARN_ENABLED, oldLangs = process.env.TR_LEARN_LANGS;
  process.env.TR_LEARN_ENABLED = 'on'; process.env.TR_LEARN_LANGS = 'ko,ja';
  const ev = envTrConfig();
  ok(ev.learnEnabled === true && ev.learnLangs.join(',') === 'ko,ja', 'env rung carries the learn pair (TR_LEARN_ENABLED/TR_LEARN_LANGS)');
  if (oldEnabled === undefined) delete process.env.TR_LEARN_ENABLED; else process.env.TR_LEARN_ENABLED = oldEnabled;
  if (oldLangs === undefined) delete process.env.TR_LEARN_LANGS; else process.env.TR_LEARN_LANGS = oldLangs;
  // index.js minting: learn labels + ln refs (static needles — the live probe
  // exercises the real route)
  ok(idx.includes("const learnLangs = (tr.learnEnabled && Array.isArray(tr.learnLangs)) ? tr.learnLangs : [];"), 'minting: learn targets join the set only when learnEnabled');
  ok(idx.includes("${isLearn ? 'Learn' : 'Make'} ${tName} (AI · ${prov.label || prov.id}) — from ${srcLabel}"), 'minting: Learn/Make {Language} (AI · Provider) labels name the provider (Task 470 multi-primary)');
  ok(idx.includes("pr: prov.id, ...(isLearn ? { ln: 1 } : {})"), 'minting: every minted ref carries pr=<provider id> (Task 470 multi-primary)');
  ok(idx.includes("...(isLearn ? { ln: 1 } : {})"), 'minting: the ln=1 code rides the minted refs');
  const trsrc = readFileSync(join(ROOT, 'src/utils/subtitleTranslation.js'), 'utf8');
  ok(trsrc.includes('ln: ref.ln ? 1 : 0'), 'materializer: the job key hashes ln (learn ≠ plain caches)');
  ok(trsrc.includes('mergeLearnCues(cues, r.cues)'), 'materializer: learn jobs merge the original beneath');
}

// ── 15. Task 428: removed keys are IGNORED at admission ─────────────────
{
  const cfg = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', sub_langs_secondary: 'ko',
    tr_gemini_api_key: 'g', tr_secondary_enabled: 'on', tr_secondary_provider: 'deepseek',
    tr_deepseek_api_key: 'd', tr_source_langs: 'fr,de', tr_learn_enabled: 'on',
    tr_learn_langs: 'hi,ar', tr_bypass_cache: 'on', tr_workflow: 'timestamps', tr_model: 'm',
  }, { allSourceIds: new Set() });
  const s = cfg.subTranslation;
  eq(s.targets, ['ko'], 'directions still derive from the languages (legacy tr_target_langs never needed)');
  eq(s.sourceLangs, ['en'], 'the legacy tr_source_langs value does NOT leak into the derived gate');
  ok(s.secondaryEnabled === undefined && s.secondaryProvider === undefined && s.bypassCache === undefined && s.workflow === undefined && s.model === undefined, 'every legacy REMOVED field is dropped at admission');
  ok(s.learnEnabled === true && s.learnLangs.join(',') === 'hi,ar', '429: the learn keys are REAL again — hi,ar admitted (the Task-428 ignore-rule no longer covers them)');
  ok(s.multi === false && s.providers.length === 0, 'no tr_multi → single-provider shape');
}

// ── 16. Task 432/433: explicit target picks (cap 6, override with fallback) ─
{
  // OVERRIDE: picks win over the secondary derivation.
  const cfg = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', sub_langs_secondary: 'ko',
    tr_gemini_api_key: 'g', tr_target_langs: 'JA, hi ,ja,zz',
  }, { allSourceIds: new Set() });
  eq(cfg.subTranslation.targets, ['ja', 'hi', 'zz'], '432: explicit picks OVERRIDE the secondary derivation (lowercased, deduped, shape-filtered)');
  eq(cfg.subTranslation.sourceLangs, ['en'], '432: the source gate stays the primary/secondary derivation (picks never touch it)');
  // CAP: a 7th+ pick never rides — and the cap is 6 since Task 433 (a
  // 6-pick csv rides IN FULL, the Task-432-era 3-pick ceiling is gone).
  const cfg2 = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', tr_target_langs: 'ko,hi,ar,fr,de,es',
  }, { allSourceIds: new Set() });
  eq(cfg2.subTranslation.targets, ['ko', 'hi', 'ar', 'fr', 'de', 'es'], `433: six picks ride IN FULL (cap 6; got ${cfg2.subTranslation.targets.join(',')})`);
  const cfg2b = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', tr_target_langs: 'ko,hi,ar,fr,de,es,pt,it',
  }, { allSourceIds: new Set() });
  eq(cfg2b.subTranslation.targets, ['ko', 'hi', 'ar', 'fr', 'de', 'es'], `433: picks capped at 6 (got ${cfg2b.subTranslation.targets.join(',')})`);
  // FALLBACK: no picks → the Task-428 merge stays the source of truth.
  const cfg3 = normalizeConfig({ tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', sub_langs_secondary: 'ko', tr_gemini_api_key: 'g' }, { allSourceIds: new Set() });
  eq(cfg3.subTranslation.targets, ['ko'], '432: no picks → the secondary derivation rides (no install changes behavior)');
  const cfg4 = normalizeConfig({ tr_enabled: 'on', tr_provider: 'gemini', sub_langs_primary: 'en', tr_gemini_api_key: 'g', tr_target_langs: '' }, { allSourceIds: new Set() });
  eq(cfg4.subTranslation.targets, ['en'], '432: empty picks + no secondary → the primary derivation rides');
  // the picks alone admit the shape (hasAny) but never flip the minting gate
  const cfg5 = normalizeConfig({ tr_target_langs: 'ko' }, { allSourceIds: new Set() });
  ok(cfg5.subTranslation != null && cfg5.subTranslation.enabled === false, '432: picks alone admit the shape; tr_enabled still decides the gate');
  // vault rung parity
  rememberTrConfig('task432-vault', { tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', sub_langs_secondary: 'ko', tr_target_langs: 'JA, hi' });
  const v = getTrConfigFor('task432-vault');
  eq(v.targets, ['ja', 'hi'], '432: vault rung carries the explicit picks (override, lowercased, deduped)');
  // store-row rung parity
  const r = resolveTrConfigFor('task432-store', () => ({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', sub_langs_secondary: 'ko', tr_target_langs: 'ja' }));
  ok(r.targets.includes('ja') && r.targets.length === 1, '432: store-row rung carries the explicit picks (override)');
  const r2 = resolveTrConfigFor('task432-store2', () => ({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'g', sub_langs_secondary: 'ko' }));
  eq(r2.targets, ['ko'], '432: store row without picks still derives from its own languages');
  // env rung parity (picks only — no derivation at the env layer)
  const oldT = process.env.TR_TARGET_LANGS;
  process.env.TR_TARGET_LANGS = 'JA, ko, fr, de';
  const ev = envTrConfig();
  eq(ev.targets, ['ja', 'ko', 'fr', 'de'], '433: env rung TR_TARGET_LANGS carries the picks — 4 now ride (cap 6)');
  process.env.TR_TARGET_LANGS = 'ko,hi,ar,fr,de,es,pt';
  const ev2 = envTrConfig();
  eq(ev2.targets, ['ko', 'hi', 'ar', 'fr', 'de', 'es'], '433: env rung picks capped at 6');
  if (oldT === undefined) delete process.env.TR_TARGET_LANGS; else process.env.TR_TARGET_LANGS = oldT;
  // UI needles: the selector, its cap label, the picker panel, the meta override
  ok(ui.includes('"Target languages"'), '432 UI: the Target languages option-block renders in the AI section');
  ok(ui.includes('Select target languages (max 6)'), '433 UI: the picker panel carries the max-6 label');
  ok(ui.includes("prev.length >= 6 ? prev : [...prev, code]"), '433 UI: a 7th pick is refused in the picker');
  ok(ui.includes('(Array.isArray(trTargets) && trTargets.length) ? trTargets : (subSecondaryLangs.length ? subSecondaryLangs'), '432 UI: the meta shows the EFFECTIVE targets (picks first, derivation fallback)');
  ok(ui.includes('config.tr_target_langs = trTargets.join(",")'), '432 UI: the save path emits the picks csv');
}

// ============ Task 450: TR verdict classes (the chip honest-headline fix) ============
// Owner: 'Gemini api key is showing invalid even if its valid and working' —
// measured on prod: the VALID key rode a Google-side 503 'high demand' and the
// binary chip headlined 'Invalid'. classifyTrVerdict stamps the class; the UI
// maps auth→Invalid (red) / quota·capacity·restricted→amber / else Error.
{
  const cls = trmod.classifyTrVerdict;
  ok(typeof cls === 'function', '450 class: classifyTrVerdict is exported');
  ok(cls(true, 'translated: "Hallo Welt."') === 'valid', '450 class: valid verdict → valid');
  ok(cls(false, 'HTTP 401: API key not valid. Please pass a valid API key.') === 'auth', '450 class: 401 → auth (the only Invalid)');
  ok(cls(false, 'HTTP 400: API_KEY_INVALID — the key is malformed') === 'auth', '450 class: API_KEY_INVALID → auth');
  ok(cls(false, 'HTTP 429: You exceeded your current quota — generate requests per day') === 'quota', '450 class: 429/quota → quota');
  ok(cls(false, 'HTTP 503: This model is currently experiencing high demand. Spikes in demand are usually temporary.') === 'capacity', '450 class: 503 high demand → capacity');
  ok(cls(false, 'Provider (gemini) failed: The operation was aborted due to timeout') === 'capacity', '450 class: transport timeout → capacity');
  ok(cls(false, 'HTTP 403: PERMISSION_DENIED — Agent Platform API has not been used in project N before or it is disabled') === 'restricted', '450 class: 403/PERMISSION_DENIED → restricted');
  ok(cls(false, 'HTTP 400: User location is not supported for the API use.') === 'restricted', '450 class: geo location refusal → restricted (measured from HK egress)');
  ok(cls(false, 'provider returned no translation') === 'error', '450 class: unclassified failure → error');
  ok(cls(false, '') === 'error', '450 class: empty message → error');
}
{
  // testTrProvider stamps verdictClass on BOTH paths and never leaks key material.
  const f503 = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 503, body: JSON.stringify({ error: { code: 503, status: 'UNAVAILABLE', message: 'The model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' } }) } }]);
  const v503 = await trmod.testTrProvider(f503, ctx, 'gemini', { provider: 'gemini', keys: { gemini: 'AIzaTESTKEYVALUE000000' } });
  ok(v503.valid === false && v503.verdictClass === 'capacity', '450 stamp: 503 test verdict carries verdictClass capacity');
  ok(!v503.message.includes('AIzaTESTKEYVALUE'), '450 stamp: AIza key never reaches the verdict message');
  const f401 = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 401, body: JSON.stringify({ error: { code: 401, status: 'UNAUTHENTICATED', message: 'API key not valid. Please pass a valid API key.' } }) } }]);
  // Task 660 security scrub: the fixture key here used to begin with the
  // real owner-key prefix (leaked with it) — now a fully fake AQ.-shaped key;
  // the mask regex (AQ\. + 8+ chars) and the 401/auth classification are
  // exercised the same.
  const v401 = await trmod.testTrProvider(f401, ctx, 'gemini', { provider: 'gemini', keys: { gemini: 'AQ.TESTFAKE00000000KEY' } });
  ok(v401.verdictClass === 'auth', '450 stamp: 401 classifies auth (new AQ. key shape included)');
  ok(!v401.message.includes('AQ.TESTFAKE'), '450 stamp: AQ.-format key never reaches the verdict message');
  const fok = mkFetcher([{ match: (u) => u.includes('generativelanguage'), reply: { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' } ] } }] }) } }]);
  const vok = await trmod.testTrProvider(fok, ctx, 'gemini', { provider: 'gemini', keys: { gemini: 'AIzaTESTKEYVALUE000000' } });
  ok(vok.valid === true && vok.verdictClass === 'valid', '450 stamp: success verdict carries verdictClass valid');
}
{
  // The UI renders the class headlines from the stamped verdict (or classifies
  // from the message itself for subtitle-provider verdicts / cached servers).
  const ui = readFileSync(join(ROOT, 'public', 'configure.js'), 'utf8');
  ok(ui.includes('const TR_CHIP_TEXT = { valid: "Valid", auth: "Invalid", quota: "Quota", capacity: "Busy", restricted: "Restricted", error: "Error", retry: "Retry" }'), '450 UI: headline map is pinned (474: + retry)');
  ok(ui.includes('const TR_CHIP_CLASS = { valid: "is-ok", auth: "is-bad", quota: "is-warn", capacity: "is-warn", restricted: "is-warn", error: "is-bad", retry: "is-muted" }'), '450 UI: chip color map is pinned (474: + retry/is-muted)');
  ok(ui.includes('TR_CHIP_TEXT[trVerdictClass(trTest[p.id])]'), '450 UI: the AI chip renders the class headline');
  ok(ui.includes('TR_CHIP_CLASS[trVerdictClass(subTest[p.id])]'), '450 UI: the subtitle chip renders the class color');
  ok(ui.includes('API key not valid/i.test(m)'), '450 UI: client fallback classifier covers the auth shape');
  const css = readFileSync(join(ROOT, 'public', 'configure.css'), 'utf8');
  ok(/\.subkey-chip\.is-warn \{/.test(css) && css.includes('var(--warn)'), '450 UI: is-warn amber rule exists');
}

console.log(JSON.stringify({ suite: 'task426_translation_unit', pass, fail }));
process.exit(fail ? 1 : 0);
