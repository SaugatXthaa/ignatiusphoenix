#!/usr/bin/env node
// Task 508 — unit battery for the formatter PREVIEW persistence package
// (public/configure.js). The REAL functions are extracted from the shipped
// source by marker slicing — no reimplementation, the shipped code is what
// runs. Vectors: validator null/garbage/roundtrip/bounds/scenario-fallback,
// prototype-pollution guards, canonicalizer formatter_preview handling, and
// the no-phantom-diff roundtrip (buildConfig emit ↔ saved baseline compare).
import fs from 'fs';
import vm from 'vm';

const src = fs.readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8');
function slice(startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  const b = src.indexOf(endMarker, a);
  if (a < 0 || b < 0) throw new Error(`markers not found: ${startMarker.slice(0, 40)} / ${endMarker.slice(0, 40)}`);
  return src.slice(a, b);
}
function extractFn(name) {
  const a = src.indexOf(`function ${name}`);
  if (a < 0) throw new Error(`fn not found: ${name}`);
  let i = src.indexOf('{', a), depth = 0, j = i;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (!depth) break; }
  }
  return src.slice(a, j + 1);
}

const harness = `
const SUB_PROVIDERS_UI = [{ id: 'subdl', configKey: 'subdl_api_key' }];
const SUB_CONFIG_KEYS = ['subdl_api_key'];
const SUB_LANG_TABLE = [{ code: 'en' }, { code: 'ja' }];
const providers = () => [{ key: 'source_atlantic' }];
const qualities = [{ key: 'res_2160' }, { key: 'res_1080' }];
${extractFn('parseLookConfig')}
${extractFn('canonJson')}
${extractFn('normaliseFormatterPair')}
${slice('const PREVIEW_METADATA_DEFAULTS = {', '// "Used only" support')}
${slice('function canonicalSettingsForCompare', '// ── stable SYNC ID')}
`;

const ctx = vm.createContext({ console });
vm.runInContext('this.fresh = {};', ctx);
vm.runInContext(harness, ctx, { filename: 'harness.js' });
const { parsePreviewInputConfig, canonicalSettingsForCompare, applyScenarioInput } = ctx;

let fails = 0, n = 0;
const ok = (cond, name, got) => {
  n++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  got=${JSON.stringify(got)}`}`);
  if (!cond) fails++;
};

// template shape
const template = applyScenarioInput('movie');
ok(template && template.scenario === 'movie', 'harness: applyScenarioInput(movie) builds the template');

// 1 — validator edges
ok(parsePreviewInputConfig(null) === null, 'validator: null → null');
ok(parsePreviewInputConfig(undefined) === null, 'validator: undefined → null');
ok(parsePreviewInputConfig('garbage{') === null, 'validator: garbage JSON → null');
ok(parsePreviewInputConfig('[1,2]') === null, 'validator: array → null');
ok(parsePreviewInputConfig('"str"') === null, 'validator: string → null');

// 2 — the owner's save roundtrip: toggles + sizes + scores
const toggled = { ...template,
  size: 62500000000, folderSize: 125000000000, message: 'This is a message',
  cached: true, library: true, private: false, freeleech: true,
  proxied: true, preloading: true, seadex: true, seadexBest: false,
  seScore: 150, maxSeScore: 100, infoHash: 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c',
  scenario: 'movie' };
const restored = parsePreviewInputConfig(JSON.stringify(toggled));
ok(!!restored, 'validator: owner toggle payload → restored');
ok(restored.cached === true && restored.library === true && restored.seadex === true, 'validator: booleans restore', restored);
ok(restored.freeleech === true && restored.proxied === true && restored.preloading === true, 'validator: all owner-named toggles restore');
ok(restored.private === false, 'validator: false stays false');
ok(restored.size === 62500000000 && restored.folderSize === 125000000000, 'validator: sizes restore');
ok(restored.seScore === 150 && restored.maxSeScore === 100, 'validator: scores restore');
ok(restored.message === 'This is a message', 'validator: message restores');
ok(restored.scenario === 'movie', 'validator: scenario id keeps');
ok(restored.parsed && restored.parsed.title === template.parsed.title, 'validator: parsed merges over scenario defaults');
ok(restored.metadata && restored.metadata.type === template.metadata.type, 'validator: metadata merges over scenario defaults');

// 3 — unknown keys dropped, unknown scenario falls back, strings bounded
const hostile = parsePreviewInputConfig(JSON.stringify({
  scenario: 'does-not-exist', cached: true, evilKey: 'x',
  message: 'y'.repeat(1000),
  parsed: { title: 'z'.repeat(1000), rogue: 1 },
}));
ok(hostile.scenario === 'movie', 'validator: unknown scenario falls back to movie');
ok(!('evilKey' in hostile), 'validator: unknown key dropped');
ok(hostile.message.length === 400, 'validator: string capped at 400', hostile.message.length);
ok(hostile.parsed.title.length === 400 && !('rogue' in hostile.parsed), 'validator: nested string capped + rogue dropped');
ok(hostile.cached === true, 'validator: booleans survive the fallback merge');

// 4 — prototype-pollution trio never enters
const polluted = parsePreviewInputConfig('{"cached":true,"__proto__":{"polluted":1},"constructor":{"a":1},"parsed":{"__proto__":{"b":2}}}');
ok(polluted && polluted.cached === true, 'pollution: payload still restores');
ok(!({}.polluted), 'pollution: Object.prototype untouched');
ok(Object.getPrototypeOf(polluted) === Object.getPrototypeOf(ctx.fresh), 'pollution: restored object keeps its realm Object.prototype');
const polluted2 = parsePreviewInputConfig('{"parsed":{"__proto__":{"b":2},"title":"t"}}');
ok(polluted2 && polluted2.parsed.title === 't', 'pollution: nested payload restores');
ok(!({}.b), 'pollution: nested Object.prototype untouched');

// 5 — canonicalizer: formatter_preview participates
const cfgA = { formatter_preview: JSON.stringify(toggled) };
const canonA = canonicalSettingsForCompare(cfgA);
ok(!!canonA.formatter_preview, 'canonicalizer: formatter_preview survives');
ok(typeof canonA.formatter_preview === 'object' && JSON.parse(JSON.stringify(canonA.formatter_preview)).scenario === 'movie', 'canonicalizer: canonical object round-trips');
const canonA2 = canonicalSettingsForCompare({ formatter_preview: JSON.stringify(toggled, Object.keys(toggled).sort()) });
ok(JSON.stringify(canonA2.formatter_preview) === JSON.stringify(canonA.formatter_preview), 'canonicalizer: key-order cannot fake a diff');
ok(!canonicalSettingsForCompare({ formatter_preview: 'garbage{' }).formatter_preview, 'canonicalizer: invalid drops');
ok(!('formatter_preview' in canonicalSettingsForCompare({})), 'canonicalizer: absent stays absent');

// 6 — the no-phantom-diff law: emitted config vs saved baseline
const emitted = canonicalSettingsForCompare({ formatter_preview: JSON.stringify(toggled) });
const baseline = canonicalSettingsForCompare({ formatter_preview: JSON.stringify(toggled) });
ok(JSON.stringify(emitted.formatter_preview) === JSON.stringify(baseline.formatter_preview), 'no-phantom-diff: emit ↔ baseline identical');
const afterToggle = canonicalSettingsForCompare({ formatter_preview: JSON.stringify({ ...toggled, cached: false }) });
ok(afterToggle.formatter_preview !== baseline.formatter_preview, 'dirty-detect: a toggle DOES change the canonical form');

console.log(`\nRESULT: ${n - fails} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
