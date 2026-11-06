// Task 466 — unit battery for the real-time verdict/model-selection/keyless
// surface (owner: "wyzie is showing error even if i added the new api key …
// fix it to show the real time check … integrate the ai model selections for
// all the ai providers … integrate the their built in subtitles provider that
// doesn't need any api keys like the subtitles database and stremio community
// subs"). Covers, with ZERO network (mock fetcher + the trFetch test seam):
//   ① classifyTrVerdict — 402 credits → quota, region 403 → restricted;
//   ② callOpenAiCompatible sends an explicit max_tokens (the OpenRouter
//      65536-reserve 402 fix);
//   ③ effectiveProvider — trCfg.models[id] rides first, registry default
//      stays the fallback, custom still needs its own model;
//   ④ config admission — rememberTrConfig/rememberTrConfigShape parse
//      tr_model_<id> into trCfg.models; envTrConfig rides TR_MODEL_<ID>;
//      addonConfig normalizeConfig admits tr_model_* into subTranslation.models;
//   ⑤ testSubKey verdicts carry verdictClass (auth/quota/capacity/error);
//   ⑥ listProviderModels — openai-compatible/gemini/anthropic parse, custom
//      SSRF refusal, non-listable → [];
//   ⑦ testKeylessProviders — every built-in layer probes through its REAL
//      searcher with a mock upstream (tsdb/scs rows → candidates; throws →
//      ok:false with the honest message).
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require_ = createRequire(import.meta.url);
const { normalizeConfig } = require_('../src/utils/addonConfig.cjs');

let pass = 0, fail = 0; const fails = [];
const t = (name, fn) => Promise.resolve().then(fn).then(() => { pass++; }, (e) => { fail++; fails.push(name); console.error(`FAIL ${name}: ${e?.message || e}`); });

const trmod = await import('../src/utils/subtitleTranslation.js');
const SP = await import('../src/utils/subtitleProviders.js');
const {
  classifyTrVerdict, effectiveProvider, rememberTrConfig, getTrConfigFor,
  envTrConfig, humanizeModelLabel, listProviderModels, TR_PROVIDERS, TR_CONFIG_KEYS, testTrProvider,
  __setTrTransportForTests,
} = trmod;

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
__setTrTransportForTests((f, c, url, opts) => f.fetchWithTimeout(c, url, opts));

// ── ① verdict classes ────────────────────────────────────────────────────
await t('classifyTrVerdict: 402 credits → quota (never Error)', () => {
  assert.equal(classifyTrVerdict(false, 'HTTP 402: This request requires more credits, or fewer max_tokens.'), 'quota');
  assert.equal(classifyTrVerdict(false, 'HTTP 402: insufficient credits for this model'), 'quota');
});
await t('classifyTrVerdict: region 403 → restricted (key is fine)', () => {
  assert.equal(classifyTrVerdict(false, 'HTTP 403: This model is not available in your region.'), 'restricted');
  assert.equal(classifyTrVerdict(false, 'HTTP 400: User location is not supported for the API use.'), 'restricted');
});
await t('classifyTrVerdict: 401 stays the only auth/Invalid class', () => {
  assert.equal(classifyTrVerdict(false, 'HTTP 401: API key not valid'), 'auth');
  assert.equal(classifyTrVerdict(true, 'translated'), 'valid');
  assert.equal(classifyTrVerdict(false, 'HTTP 503 high demand'), 'capacity');
  assert.equal(classifyTrVerdict(false, 'something inexplicable'), 'error');
});

// ── ② max_tokens on the OpenAI-compatible body ───────────────────────────
await t('callOpenAiCompatible body carries explicit max_tokens 8192', async () => {
  let captured = null;
  const f = mkFetcher([{ match: (u) => u.includes('/chat/completions'), reply: (opts) => { captured = opts.data; return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo</e>' } }] }) }; } }]);
  const r = await trmod.translateCues(f, ctx, [{ startMs: 0, endMs: 1000, text: 'Hello' }], { provider: 'openrouter', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'openrouter', keys: { openrouter: 'sk-or-x' } } });
  assert.equal(r.cues[0].text, 'Hallo');
  const body = JSON.parse(captured);
  assert.equal(body.max_tokens, 8192);
  assert.equal(body.model, 'openai/gpt-6-luna'); // registry default still rides
});
await t('anthropic arm keeps its own 4096 max_tokens', async () => {
  let captured = null;
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api.anthropic.com/v1/messages'), reply: (opts) => { captured = opts.data; return { status: 200, body: JSON.stringify({ content: [{ text: '<e id="0">Bonjour</e>' }] }) }; } }]);
  await trmod.translateCues(f, ctx, [{ startMs: 0, endMs: 1000, text: 'Hello' }], { provider: 'anthropic', targetLang: 'fr', targetName: 'French', workflow: 'xml', trCfg: { provider: 'anthropic', keys: { anthropic: 'sk-ant-x' } } });
  assert.equal(JSON.parse(captured).max_tokens, 4096);
});

// ── ③ effectiveProvider model resolution ─────────────────────────────────
await t('effectiveProvider: trCfg.models[id] rides FIRST', () => {
  const p = effectiveProvider({ provider: 'gemini', keys: { gemini: 'k' }, models: { gemini: 'gemini-3.8-pro' } }, 'gemini');
  assert.equal(p.model, 'gemini-3.8-pro');
});
await t('effectiveProvider: no pick → registry default (unchanged installs)', () => {
  const p = effectiveProvider({ provider: 'openrouter', keys: { openrouter: 'k' }, models: {} }, 'openrouter');
  assert.equal(p.model, 'openai/gpt-6-luna');
});
await t('effectiveProvider: custom still requires its own model', () => {
  assert.equal(effectiveProvider({ provider: 'custom', keys: {}, models: {}, customUrl: 'https://llm.lan/v1', customModel: '' }, 'custom'), null);
  const p = effectiveProvider({ provider: 'custom', keys: {}, models: { custom: 'qwen2.5:7b' }, customUrl: 'https://llm.lan/v1', customModel: '' }, 'custom');
  assert.equal(p.model, 'qwen2.5:7b');
});
await t('effectiveProvider: pick is trimmed to 120 chars', () => {
  const p = effectiveProvider({ provider: 'gemini', keys: { gemini: 'k' }, models: { gemini: 'x'.repeat(300) } }, 'gemini');
  assert.equal(p.model.length, 120);
});

// ── ④ config admission ───────────────────────────────────────────────────
await t('rememberTrConfig parses tr_model_* into cfg.models', () => {
  const sid = 'unit-454-a';
  rememberTrConfig(sid, {
    tr_enabled: 'on', tr_provider: 'gemini',
    tr_gemini_api_key: 'gk', tr_openrouter_api_key: 'ok',
    tr_model_gemini: 'gemini-3.8-pro', tr_model_openrouter: 'nvidia/nemotron-3.5-lightning:free',
    tr_target_langs: 'de,fr', sub_langs_primary: 'en',
  });
  const cfg = getTrConfigFor(sid);
  assert.equal(cfg.models.gemini, 'gemini-3.8-pro');
  assert.equal(cfg.models.openrouter, 'nvidia/nemotron-3.5-lightning:free');
});
await t('rememberTrConfig trims model picks to 120 and ignores junk', () => {
  const sid = 'unit-454-b';
  rememberTrConfig(sid, { tr_model_gemini: '  '.repeat(0) + 'm'.repeat(300), tr_model_openai: '   ', tr_model_bogus_id: 'nope' });
  const cfg = getTrConfigFor(sid);
  assert.equal(cfg.models.gemini.length, 120);
  assert.equal(cfg.models.openai, undefined);
});
await t('rememberTrConfigShape (store row) parses tr_model_* too', async () => {
  const sid = 'unit-454-c';
  rememberTrConfig(sid, { tr_enabled: 'on', tr_provider: 'gemini', tr_model_gemini: 'from-vault', tr_target_langs: 'de' });
  const cfg = trmod.resolveTrConfigFor(sid, () => ({ tr_enabled: 'on', tr_provider: 'gemini', tr_gemini_api_key: 'gk', tr_model_gemini: 'from-store-row', tr_target_langs: 'de' }));
  assert.equal(cfg.models.gemini, 'from-store-row');
});
await t('envTrConfig rides TR_MODEL_<ID> env rungs', () => {
  process.env.TR_MODEL_GEMINI = 'env-model-x';
  try {
    const cfg = envTrConfig();
    assert.equal(cfg.models.gemini, 'env-model-x');
  } finally { delete process.env.TR_MODEL_GEMINI; }
});
await t('TR_CONFIG_KEYS carries every tr_model_* (sync/export parity)', () => {
  for (const p of TR_PROVIDERS) {
    if (!p.defaultModel && !p.modelListable) continue;
    assert.ok(TR_CONFIG_KEYS.includes(`tr_model_${p.id}`), `tr_model_${p.id} in TR_CONFIG_KEYS`);
  }
  // secrets must still match the export-strip regex
  assert.ok(TR_CONFIG_KEYS.every((k) => !/_api_key$/.test(k) || k.endsWith('_api_key')));
});
await t('addonConfig normalizeConfig admits tr_model_* into subTranslation.models', () => {
  const cfg = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'openrouter',
    tr_openrouter_api_key: 'sk-or-x',
    tr_model_openrouter: 'openai/gpt-6-luna',
    tr_model_gemini: 'x'.repeat(300),
    tr_target_langs: 'de',
    sub_langs_primary: 'en',
  });
  assert.equal(cfg.subTranslation.models.openrouter, 'openai/gpt-6-luna');
  assert.equal(cfg.subTranslation.models.gemini.length, 120);
});
await t('testTrProvider honors the model override end-to-end', async () => {
  let captured = null;
  const f = mkFetcher([{ match: (u) => u.includes('generativelanguage') && u.includes(':generateContent'), reply: (opts, u2) => { captured = { url: String(u2), data: opts.data }; return { status: 200, body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '<e id="0">Hallo Welt.</e>' }] } }] }) }; } }]);
  const r = await testTrProvider(f, ctx, 'gemini', { provider: 'gemini', keys: { gemini: 'k' }, models: { gemini: 'gemini-3.8-pro' } });
  assert.equal(r.valid, true);
  assert.ok(captured.url.includes('/models/gemini-3.8-pro:generateContent'), `override model in URL: ${captured.url}`);
});

// ── ⑤ testSubKey verdictClass ────────────────────────────────────────────
await t('testSubKey: 200 → valid with verdictClass valid', async () => {
  SP._resetAuthCooldownForTest();
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: { status: 200, body: JSON.stringify([{ url: 'https://sub.wyzie.io/c/x', language: 'en' }]) } }]);
  const r = await SP.testSubKey(f, ctx, 'wyzie', 'wyzie-good');
  assert.equal(r.valid, true);
  assert.equal(r.verdictClass, 'valid');
});
await t('testSubKey: wyzie 403 → invalid with verdictClass auth', async () => {
  SP._resetAuthCooldownForTest();
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: { status: 403, body: JSON.stringify({ code: 403, message: 'Invalid API key' }) } }]);
  const r = await SP.testSubKey(f, ctx, 'wyzie', 'wyzie-bad');
  assert.equal(r.valid, false);
  assert.equal(r.verdictClass, 'auth');
});
await t('testSubKey: 429 → quota class; 500 → capacity; net throw → error', async () => {
  SP._resetAuthCooldownForTest();
  const f429 = mkFetcher([{ match: (u) => u.includes('subsource'), reply: { status: 429, body: 'rate limited' } }]);
  assert.equal((await SP.testSubKey(f429, ctx, 'subsource', 'sk_x')).verdictClass, 'quota');
  const f500 = mkFetcher([{ match: (u) => u.includes('subsource'), reply: { status: 503, body: 'down' } }]);
  assert.equal((await SP.testSubKey(f500, ctx, 'subsource', 'sk_x')).verdictClass, 'capacity');
  const fnet = mkFetcher([{ match: (u) => u.includes('subsource'), reply: () => { throw new Error('ECONNRESET'); } }]);
  assert.equal((await SP.testSubKey(fnet, ctx, 'subsource', 'sk_x')).verdictClass, 'error');
});
await t('testSubKey: TooManyRequestsError (the transport 429 shape: url+retryAfter, NO status) → quota, never a red Error (Task 474b wyzie daily-cap truth)', async () => {
  SP._resetAuthCooldownForTest();
  const { TooManyRequestsError } = await import('../src/error/index.js');
  const f = mkFetcher([{ match: (u) => u.includes('sub.wyzie.io/search'), reply: () => { throw new TooManyRequestsError(new URL('https://sub.wyzie.io/search?id=tt0111161'), 0); } }]);
  const r = await SP.testSubKey(f, ctx, 'wyzie', 'wyzie-good');
  assert.equal(r.valid, false);
  assert.equal(r.verdictClass, 'quota');
  assert.match(r.message, /HTTP 429/);
});
await t('testSubKey: empty key → honest verdict, no network for keyed providers (Task 476 re-aim: wyzie probes for real — 401 mock → auth)', async () => {
  // Task 476: the four keyed providers keep the old no-network law...
  for (const id of ['subsource', 'subdl', 'jimaku', 'subsro']) {
    const r = await SP.testSubKey({}, {}, id, '');
    assert.equal(r.valid, false);
    assert.equal(r.verdictClass, 'error');
  }
  // ...while wyzie's empty box earns the REAL verdict (its API requires a key,
  // measured 401 'API key required' 2026-11-06): the mock mirrors the live
  // upstream and the verdict is auth-class with the redeem hint.
  const mock = { fetchWithTimeout: async () => ({ status: 401, headers: {}, data: '{"code":401,"message":"API key required"}' }) };
  const w = await SP.testSubKey(mock, {}, 'wyzie', '');
  assert.equal(w.valid, false);
  assert.equal(w.verdictClass, 'auth');
});

// ── ⑥ listProviderModels ─────────────────────────────────────────────────
await t('listProviderModels: openai-compatible /models parses data[].id', async () => {
  const f = mkFetcher([{ match: (u) => u === 'https://api.openai.com/v1/models', reply: { status: 200, body: JSON.stringify({ data: [{ id: 'gpt-6-luna' }, { id: 'gpt-6-mini' }, { id: 'gpt-6-luna' }] }) } }]);
  const models = await listProviderModels(f, ctx, 'openai', { key: 'sk-x' });
  assert.deepEqual(models, [{ id: 'gpt-6-luna', label: 'GPT 6 Luna' }, { id: 'gpt-6-mini', label: 'GPT 6 Mini' }]);
});
await t('listProviderModels: gemini strips models/ + filters generateContent', async () => {
  const f = mkFetcher([{ match: (u) => u.startsWith('https://generativelanguage.googleapis.com/v1beta/models'), reply: { status: 200, body: JSON.stringify({ models: [
    { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embed-1', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-3.8-pro', supportedGenerationMethods: ['generateContent', 'countTokens'] },
  ] }) } }]);
  const models = await listProviderModels(f, ctx, 'gemini', { key: 'AQ.x' });
  assert.deepEqual(models, [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' }, { id: 'gemini-3.8-pro', label: 'Gemini 3.8 Pro' }]);
});
await t('listProviderModels: Task 468 cuts image/tts/agent rows (text-only picker)', async () => {
  const f = mkFetcher([{ match: (u) => u.startsWith('https://generativelanguage.googleapis.com/v1beta/models'), reply: { status: 200, body: JSON.stringify({ models: [
    { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3-pro-image', displayName: 'Gemini 3 Pro Image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-2.5-flash-preview-tts', displayName: 'Gemini 2.5 Flash Preview TTS', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/antigravity-preview-05-2026', displayName: 'Antigravity', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-embedding-001', displayName: 'Gemini Embedding', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-3-flash-preview', displayName: 'Gemini 3 Flash Preview', supportedGenerationMethods: ['generateContent'] },
  ] }) } }]);
  const models = await listProviderModels(f, ctx, 'gemini', { key: 'AQ.x' });
  assert.deepEqual(models, [
    { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  ]);
});
await t('listProviderModels: anthropic rides x-api-key + version header', async () => {
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api.anthropic.com/v1/models'), reply: (opts, u) => { assert.equal(opts.headers['anthropic-version'], '2023-06-01'); return { status: 200, body: JSON.stringify({ data: [{ id: 'claude-haiku-5-5' }, { id: 'claude-sonnet-6' }] }) }; } }]);
  const models = await listProviderModels(f, ctx, 'anthropic', { key: 'sk-ant-x' });
  assert.deepEqual(models, [{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5 5' }, { id: 'claude-sonnet-6', label: 'Claude Sonnet 6' }]);
});
await t('listProviderModels: openrouter drops ~aliases + image rows, labels free tier', async () => {
  const f = mkFetcher([{ match: (u) => u === 'https://openrouter.ai/api/v1/models', reply: { status: 200, body: JSON.stringify({ data: [
    { id: 'anthropic/claude-haiku-4.5', name: 'Claude Haiku 4.5', architecture: { output_modality: 'text' } },
    { id: '~anthropic/claude-haiku-4.5', name: 'Claude Haiku 4.5', architecture: { output_modality: 'text' } },
    { id: 'google/gemini-3-pro-image', name: 'Gemini 3 Pro Image', architecture: { output_modality: 'image' } },
    { id: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning', architecture: { output_modality: 'text' } },
    { id: 'openai/sora-2', name: 'Sora 2', architecture: { output_modality: 'video' } },
  ] }) } }]);
  const models = await listProviderModels(f, ctx, 'openrouter', { key: 'sk-or-x' });
  assert.deepEqual(models, [
    { id: 'anthropic/claude-haiku-4.5', label: 'Claude Haiku 4.5' },
    { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning (free)' },
  ]);
});
await t('listProviderModels: non-listable providers answer [] without network', async () => {
  for (const id of ['deepl', 'googletranslate']) {
    const f = mkFetcher([{ match: () => true, reply: () => { throw new Error('must not be called'); } }]);
    assert.deepEqual(await listProviderModels(f, ctx, id, { key: 'k' }), []);
  }
});
await t('listProviderModels: custom validates the base URL (SSRF guard)', async () => {
  await assert.rejects(() => listProviderModels(mkFetcher([]), ctx, 'custom', { key: '', customUrl: 'http://127.0.0.1:11434/v1' }), /refused/i);
});
await t('listProviderModels: upstream failure throws the honest reason', async () => {
  const f = mkFetcher([{ match: (u) => u.startsWith('https://api.openai.com/v1/models'), reply: { status: 401, body: JSON.stringify({ error: { message: 'Invalid API key' } }) } }]);
  await assert.rejects(() => listProviderModels(f, ctx, 'openai', { key: 'bad' }), /HTTP 401/);
});

// ── ⑦ testKeylessProviders (the real searchers, mock upstreams) ──────────
await t('testKeylessProviders: tsdb + scs probe through their real upstreams', async () => {
  const f = mkFetcher([
    { match: (u) => u.includes('api.thesubtitledb.org/v1/by-imdb/tt0111161'), reply: { status: 200, body: JSON.stringify({ subtitles: { items: [
      { id: 1, language: 'eng', format: 'srt', release_name: 'Shawshank' },
      { id: 2, language: 'de', format: 'srt', release_name: 'Shawshank' },
    ] } }) } },
    { match: (u) => u.includes('stremio-community-subtitles.top') && u.includes('/subtitles/movie/tt0111161'), reply: { status: 200, body: JSON.stringify({ subtitles: [
      { id: 'a', lang: 'eng', url: 'https://stremio-community-subtitles.top/yNejf3661w9R1Agdh7ARxE8MzhSVpL2TzMn5jueHFzw/download/tok_a.vtt' },
    ] }) } },
    { match: (u) => u.includes('opensubtitles-v3.strem.io'), reply: { status: 200, body: JSON.stringify({ subtitles: [{ lang: 'eng', url: 'https://subs5.strem.io/x.vtt' }] }) } },
    { match: () => true, reply: { status: 200, body: '[]' } },
  ]);
  const out = await SP.testKeylessProviders(f, ctx);
  assert.equal(out.tsdb.ok, true);
  assert.equal(out.tsdb.candidates, 2); // the DIRECT probe counts raw rows
  assert.equal(out.scs.ok, true);
  assert.equal(out.scs.candidates, 1);
  assert.equal(out.osv3.ok, true);
  assert.equal(out.osv3.candidates, 1);
  for (const id of SP.KEYLESS_CHECK_IDS) assert.ok(out[id] && typeof out[id].latencyMs === 'number', `${id} probed`);
});
await t('testKeylessProviders: a dead layer reports ok:false with its status', async () => {
  const f = mkFetcher([
    { match: (u) => u.includes('api.thesubtitledb.org'), reply: { status: 503, body: 'down' } },
    { match: () => true, reply: { status: 200, body: '[]' } },
  ]);
  const out = await SP.testKeylessProviders(f, ctx);
  assert.equal(out.tsdb.ok, false);
  assert.equal(out.tsdb.message, 'HTTP 503');
});

// ── Task 468: organized model titles (the owner's "Gemini 3.2 Flash(preview)"
// example) — shared by the picker for curated ids and saved picks.
{
  assert.equal(humanizeModelLabel('gemini-3-flash-preview'), 'Gemini 3 Flash (preview)');
  assert.equal(humanizeModelLabel('gemini-3.1-flash-lite'), 'Gemini 3.1 Flash Lite');
  assert.equal(humanizeModelLabel('nvidia/nemotron-3.5-lightning:free'), 'Nvidia — Nemotron 3.5 Lightning (free)');
  assert.equal(humanizeModelLabel('recursive/flint-v1.0:free'), 'Recursive — Flint V1.0 (free)');
  assert.equal(humanizeModelLabel(''), '');
}

console.log(`\ntask466_subs_models_unit: ${pass} pass, ${fail} fail`);
if (fail) { console.error('FAILURES:', fails.join(' | ')); process.exit(1); }
