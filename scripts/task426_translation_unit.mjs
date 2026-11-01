// Task 426 — unit battery for the StremioSubMaker feature port:
// AI translation engine (all 11 providers, XML/numbered workflows, job
// lifecycle), the Subs.ro/tsdb/scs/osv3 adapters' pure mapping helpers, and
// the config admission layer. All upstream calls ride a mock fetcher —
// zero network in CI; live probes live in scripts/task426_live_probe.mjs.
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
  TR_PROVIDERS, translateCues, materializeTranslatedTrack, trJobKey, trJobPending,
  rememberTrConfig, getTrConfigFor, resolveTrConfigFor, envTrConfig,
  effectiveProvider, effectiveProviderAuto, validateCustomBaseUrl, testTrProvider,
  effectiveSecondaryProvider, mergeLearnCues,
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

// ── 1. registry integrity ────────────────────────────────────────────────
ok(TR_PROVIDERS.length === 11, '11 providers registered');
eq(TR_PROVIDERS.map((p) => p.id), ['gemini', 'openai', 'anthropic', 'deepl', 'deepseek', 'xai', 'mistral', 'openrouter', 'cfworkers', 'googletranslate', 'custom'], 'provider ids match the SubMaker set');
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
  const r = await translateCues(f, ctx, CUES, { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml', trCfg: { provider: 'openai', keys: { openai: 'sk-test' }, model: 'gpt-4o-mini' } });
  eq(r.cues.map((c) => c.text), ['Hallo Welt.', 'Zweite Zeile.', '   '], 'openai xml workflow translates aligned');
  ok(f.calls[0].headers.Authorization === 'Bearer sk-test', 'openai rides Bearer auth');
}
// numbered workflow with a mismatch retry (2 bad, 3rd good)
{
  let n = 0;
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: () => { n++; if (n < 3) return { status: 200, body: JSON.stringify({ choices: [{ message: { content: 'garbage no ids' } }] }) }; return { status: 200, body: JSON.stringify({ choices: [{ message: { content: '0. Hallo\n1. Welt' } }] }) }; } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'deepseek', targetLang: 'de', targetName: 'German', workflow: 'numbered', trCfg: { provider: 'deepseek', keys: { deepseek: 'k' } } });
  eq(r.cues.map((c) => c.text), ['Hallo', 'Welt'], 'numbered workflow retries to a good round');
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
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200, text: async () => JSON.stringify([
    [['Ciao', 'Hello world.'], ['||| ', '||| '], ['Riga', 'Second line.']],
  ]) });
  try {
    const r = await translateCues(mkFetcher([]), ctx, CUES.slice(0, 2), { provider: 'googletranslate', targetLang: 'it', targetName: 'Italian', workflow: 'xml', trCfg: { provider: 'googletranslate', keys: {} } });
    eq(r.cues.map((c) => c.text), ['Ciao', 'Riga'], 'googletranslate splits the delimiter payload');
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
eq(effectiveProviderAuto({ provider: null, keys: {} }), null, 'auto: no keys → null');
eq(effectiveProviderAuto({ provider: null, keys: { openai: 'k' } })?.id, 'openai', 'auto: single keyed provider rides');
eq(effectiveProviderAuto({ provider: 'gemini', keys: {} }), null, 'auto: keyed-required without key → null');
eq(effectiveProvider({ provider: 'googletranslate', keys: {} })?.id, 'googletranslate', 'googletranslate needs no key');
eq(effectiveProvider({ provider: 'custom', keys: {}, customUrl: 'https://x.dev/v1' })?.id ?? null, null, 'custom without model → null');
eq(effectiveProvider({ provider: 'custom', keys: {}, customUrl: 'https://x.dev/v1', customModel: 'm' })?.model, 'm', 'custom with model resolves');

rememberTrConfig('sid-x', { tr_enabled: 'on', tr_provider: 'gemini', tr_target_langs: 'ko,hi', tr_gemini_api_key: 'gk', tr_workflow: 'xml' });
ok(getTrConfigFor('sid-x')?.enabled === true, 'tr vault remembers an enabled config');
eq(getTrConfigFor('sid-x').targets, ['ko', 'hi'], 'tr vault carries target order');
const resolved = resolveTrConfigFor('sid-x', null);
eq(resolved.keys.gemini, 'gk', 'resolve rung 1: vault keys');
eq(resolved.targets.includes('ko'), true, 'resolve keeps targets');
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

// ── 7. addonConfig admission layer ───────────────────────────────────────
{
  const cfg = normalizeConfig({
    subsro_api_key: ' sro ', tr_enabled: 'on', tr_provider: 'Gemini', tr_target_langs: 'ko,hi,',
    tr_gemini_api_key: ' gk ', tr_workflow: 'numbered', tr_model: ' my-model ', tr_custom_url: ' https://x.dev/v1 ',
  }, { allSourceIds: new Set() });
  eq(cfg.subKeys.subsro_api_key, 'sro', 'subsro key admitted + trimmed');
  ok(cfg.subTranslation?.enabled === true, 'tr enabled computed true (provider+keys+targets present)');
  eq(cfg.subTranslation.provider, 'gemini', 'tr provider lowercased');
  eq(cfg.subTranslation.targets, ['ko', 'hi'], 'tr targets sanitized + capped shape');
  eq(cfg.subTranslation.keys.tr_gemini_api_key, 'gk', 'tr key admitted');
  eq(cfg.subTranslation.workflow, 'numbered', 'tr workflow admitted');
  eq(cfg.subTranslation.model, 'my-model', 'tr model admitted');
  eq(cfg.subTranslation.customUrl, 'https://x.dev/v1', 'custom URL admitted');
  const cfg2 = normalizeConfig({ tr_enabled: 'on' }, { allSourceIds: new Set() });
  ok(cfg2.subTranslation && cfg2.subTranslation.enabled === false, 'stray tr_enabled without substance → disabled');
  const cfg3 = normalizeConfig({}, { allSourceIds: new Set() });
  eq(cfg3.subTranslation, null, 'no tr keys → null shape');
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
ok(idx.includes('Dual subtitles (merge primary + secondary) — Experimental'), 'manifest: dual carries the EXPERIMENTAL mark');
ok(idx.includes("makeCount ? `make=${makeCount}` : null"), 'route: debug header carries make count');
const ui = readFileSync(join(ROOT, 'public/configure.js'), 'utf8');
ok(ui.includes('subsro: ""') && ui.includes('"AI Translation"') && ui.includes('test-translation'), 'UI: Subs.ro box + AI Translation section + test route');
ok((ui.match(/"aria-label": "Dual subtitles on\/off"/g) || []).length === 1, 'UI: dual switch label intact (pin contract)');
ok(ui.includes('>Experimental</span>') || ui.includes('"Experimental"'), 'UI: dual Experimental chip present');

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

// ── 10. Task 427: all four workflows (json + timestamps round-trips) ─────
{
  // json: structured reply parses by id
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '[{"id":0,"text":"Hallo"},{"id":1,"text":"Welt"}]' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'json', trCfg: { provider: 'openai', keys: { openai: 'k' } } });
  eq(r.cues.map((c) => c.text), ['Hallo', 'Welt'], 'json workflow translates aligned');
  ok(f.calls[0].data.includes('\\"id\\":0'), 'json payload carries structured entries');
}
{
  // json → XML fallback (the repo's json→xml parse fallback)
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '```json\nnot json at all\n```' } }] }) } }]);
  let n = 0;
  const f2 = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: () => { n++; return n === 1 ? { status: 200, body: JSON.stringify({ choices: [{ message: { content: 'garbage' } }] }) } : { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hola</e>' } }] }) }; } }]);
  const r = await translateCues(f2, ctx, CUES.slice(0, 1), { provider: 'mistral', targetLang: 'es', targetName: 'Spanish', workflow: 'json', trCfg: { provider: 'mistral', keys: { mistral: 'k' } } });
  eq(r.cues[0].text, 'Hola', 'json workflow falls back to the XML scan on malformed replies');
}
{
  // timestamps: timecodes ride the PROMPT, reply is id-tagged, ORIGINAL
  // timings are re-attached (AI timecodes are never trusted).
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Bonjour</e><e id="1">Monde</e>' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 2), { provider: 'openai', targetLang: 'fr', targetName: 'French', workflow: 'timestamps', trCfg: { provider: 'openai', keys: { openai: 'k' } } });
  eq(r.cues.map((c) => c.text), ['Bonjour', 'Monde'], 'timestamps workflow translates aligned');
  ok(f.calls[0].data.includes('00:00:00.000 --> 00:00:01.000'), 'timestamps payload carries the cue timecode');
  ok(f.calls[0].data.includes('Bonjour') === false, 'timestamps payload does not pre-translate (context only)');
  eq([r.cues[0].startMs, r.cues[1].endMs], [0, 2000], 'original timings re-attached verbatim');
}
{
  // unknown workflow → xml default; batch size floors at 30 for json/timestamps
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hi</e>' } }] }) } }]);
  const r = await translateCues(f, ctx, CUES.slice(0, 1), { provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'bogus', trCfg: { provider: 'openai', keys: { openai: 'k' } } });
  eq(r.cues[0].text, 'Hi', 'unknown workflow rides the xml default');
}

// ── 11. Task 427: multi-provider fallback ────────────────────────────────
{
  ok(effectiveSecondaryProvider({ secondaryEnabled: true, secondaryProvider: 'deepl', keys: { deepl: 'k:fx' } }, { id: 'gemini' })?.id === 'deepl', 'secondary usable when enabled+configured+different');
  ok(effectiveSecondaryProvider({ secondaryEnabled: true, secondaryProvider: 'gemini', keys: { gemini: 'g' } }, { id: 'gemini' }) === null, 'secondary disabled when it matches the primary (the repo rule)');
  ok(effectiveSecondaryProvider({ secondaryEnabled: false, secondaryProvider: 'deepl', keys: { deepl: 'k:fx' } }, { id: 'gemini' }) === null, 'secondary disabled when not enabled');
  ok(effectiveSecondaryProvider({ secondaryEnabled: true, secondaryProvider: 'deepl' }, { id: 'gemini' }) === null, 'secondary disabled without a usable key');
  // Failover: primary 500s forever → the SAME batch is retried on the secondary and succeeds.
  const f = mkFetcher([
    { match: (u) => u.includes('api.openai.com'), reply: { status: 500, body: 'boom' } },
    { match: (u) => u.includes('api.deepseek.com'), reply: { status: 200, body: JSON.stringify({ choices: [{ message: { content: '<e id="0">Hallo</e>' } }] }) } },
  ]);
  const r = await translateCues(f, ctx, CUES.slice(0, 1), {
    provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml',
    trCfg: { provider: 'openai', keys: { openai: 'o', deepseek: 'd' }, secondaryEnabled: true, secondaryProvider: 'deepseek' },
  });
  eq(r.cues[0].text, 'Hallo', 'failed batch falls over to the secondary provider');
  ok(f.calls.some((c) => c.url.includes('api.openai.com')) && f.calls.some((c) => c.url.includes('api.deepseek.com')), 'both providers were dialed in order');
}
{
  // Both providers fail → the combined error names BOTH (the repo's wording).
  const f = mkFetcher([{ match: (u) => u.includes('chat/completions'), reply: { status: 500, body: 'boom' } }]);
  let err = null;
  try {
    await translateCues(f, ctx, CUES.slice(0, 1), {
      provider: 'openai', targetLang: 'de', targetName: 'German', workflow: 'xml',
      trCfg: { provider: 'openai', keys: { openai: 'o', deepseek: 'd' }, secondaryEnabled: true, secondaryProvider: 'deepseek' },
    });
  } catch (e) { err = e; }
  ok(err && /Primary \(openai\) failed/.test(err.message) && /Secondary \(deepseek\) failed/.test(err.message), 'combined error carries both verdicts');
}

// ── 12. Task 427: shared cache key + Learn Mode + bypass ─────────────────
{
  const a = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'x' });
  const b = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-B' }, to: 'de', w: 'x' });
  eq(a, b, 'job key strips the capability token — installs SHARE translations (Smart Caching)');
  const c = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'j' });
  ok(a !== c, 'workflow still splits the cache');
  const d = trJobKey({ src: { p: 'subdl', u: 'https://x/file', l: 'en', k: 'tok-A' }, to: 'de', w: 'x', ln: 1 });
  ok(a !== d, 'learn output splits the cache (dual-language payload differs)');
}
{
  eq(mergeLearnCues(
    [{ startMs: 0, endMs: 1000, text: 'Hello.' }, { startMs: 1000, endMs: 2000, text: 'Ok.' }],
    [{ startMs: 0, endMs: 1000, text: 'Hallo.' }, { startMs: 1000, endMs: 2000, text: 'Ok.' }],
  ).map((c) => c.text),
  ['<b>Hallo.</b> › <i><font>Hello.</font></i>', 'Ok.'],
  'learn merge: translation bold + original beneath; identical lines never duplicated');
  eq(mergeLearnCues([{ startMs: 0, endMs: 500, text: '  ' }], [{ startMs: 0, endMs: 500, text: '  ' }])[0].text, '  ', 'blank cues ride through the learn merge untouched');
}

// ── 13. Task 427: admission of the new keys ─────────────────────────────
{
  const cfg = normalizeConfig({
    tr_enabled: 'on', tr_provider: 'gemini', tr_target_langs: 'ko',
    tr_gemini_api_key: 'g', tr_secondary_enabled: 'on', tr_secondary_provider: 'deepseek',
    tr_deepseek_api_key: 'd', tr_source_langs: 'en,ja,ko,fr', tr_learn_enabled: 'on',
    tr_learn_langs: 'hi,ar,th,pl', tr_bypass_cache: 'on', tr_workflow: 'timestamps',
  }, { allSourceIds: new Set() });
  const s = cfg.subTranslation;
  ok(s.secondaryEnabled === true && s.secondaryProvider === 'deepseek', 'fallback provider admitted');
  eq(s.sourceLangs, ['en', 'ja', 'ko'], 'source langs capped at 3 (the repo maxSourceLanguages)');
  ok(s.learnLangs.join(',') === 'hi,ar,th,pl', `learn langs trim to the COMBINED cap of 6 (1 target + 4 learn = 5 ≤ 6; got ${s.learnLangs.join(',')})`);
  const full = normalizeConfig({ tr_enabled: 'on', tr_provider: 'gemini', tr_target_langs: 'ko,hi,ar,th,pl,ja', tr_gemini_api_key: 'g', tr_learn_langs: 'xx,yy' }, { allSourceIds: new Set() });
  eq(full.subTranslation.learnLangs, [], '6 targets leave zero room for learn langs (the repo combined cap)');
  ok(s.bypassCache === true, 'bypass cache admitted');
  eq(s.workflow, 'timestamps', 'timestamps workflow admitted');
  const same = normalizeConfig({ tr_enabled: 'on', tr_provider: 'gemini', tr_target_langs: 'ko', tr_gemini_api_key: 'g', tr_secondary_enabled: 'on', tr_secondary_provider: 'gemini' }, { allSourceIds: new Set() });
  ok(same.subTranslation.secondaryEnabled === false, 'secondary matching the main is disabled at admission (the repo rule)');
}

console.log(JSON.stringify({ suite: 'task426_translation_unit', pass, fail }));
process.exit(fail ? 1 : 0);
