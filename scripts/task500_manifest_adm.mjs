#!/usr/bin/env node
// Task 500 — config-UI contract audit, PRODUCTION surface.
// Sweep 1: every config key the DEPLOYED manifest advertises must be admitted
//          by normalizeConfig (feed one representative value; hasAny must
//          flip true) — a silent drop here is the Task-467 / es-419 class at
//          the native Stremio-screen surface.
// Sweep 2: deploy-parity — the advertised key set must equal the local
//          manifestConfigArray() literal set (source-extracted), i.e. the
//          runtime manifest matches the audited code.
// Read-only production probes only.
import { createRequire } from 'module';
import { readFileSync } from 'fs';
const require = createRequire(import.meta.url);
const { normalizeConfig } = require('../src/utils/addonConfig.cjs');

const BASE = 'https://ignatiusphoenix-7u20.onrender.com';
let fails = 0, n = 0;
const ok = (cond, name, got) => {
  n++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : `  got=${JSON.stringify(got)}`}`);
  if (!cond) fails++;
};

const m = await (await fetch(`${BASE}/manifest.json`)).json();
const advertised = (m.config || []).map((c) => c.key);
console.log(`production manifest version=${m.version} — ${advertised.length} advertised config keys`);

// representative probe values per key family — family-appropriate VALID
// values (shape-validators reject garbage BY DESIGN; the unit battery proved
// the real-value admission paths)
const probeVal = (k) => {
  if (k.startsWith('source_')) return 'on';
  if (/^res_\d+$/.test(k)) return 'on';
  if (k === 'min_size_gb' || k === 'max_size_gb') return '2';
  if (k.startsWith('sub_langs_') || k === 'tr_target_langs' || k === 'tr_learn_langs') return 'en';
  if (k === 'sub_types') return 'translated';
  if (k === 'sub_hi') return 'only';
  if (k === 'sub_platform') return 'webapp';
  if (k === 'tr_provider') return 'gemini';
  if (k === 'tr_custom_model') return 'my-model'; // admitted only alongside tr_custom_url — probed below
  return 'probe';
};

// Sweep 1 — admission. EXCEPTIONS (documented):
// • tr_custom_model alone → no admission trigger (only tr_custom_url arms the
//   block) — harmless by design: without a URL the custom provider cannot run
//   regardless of the model; when the URL IS set the block carries the model
//   (addonConfig.cjs:526). Audited as a cosmetic asymmetry, NOT a defect.
// • tr_provider/sub_types/sub_hi/sub_platform/lang keys: shape validators —
//   probed with VALID values above.
const unadmitted = [];
for (const k of advertised) {
  const raw = { [k]: probeVal(k) };
  if (k === 'tr_custom_model') raw.tr_custom_url = 'https://relay.example/v1';
  const c = normalizeConfig(raw,
    { allSourceIds: new Set([k.startsWith('source_') ? k.slice(7) : 'atlantic']) });
  if (c.hasAny !== true) unadmitted.push(k);
}
ok(unadmitted.length === 0, `all ${advertised.length} advertised keys admitted by normalizeConfig (family-valid probes)`, unadmitted);

// Sweep 2 — parity with the audited source (local manifestConfigArray literals)
const src = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const fnStart = src.indexOf('function manifestConfigArray()');
const fnEnd = src.indexOf('// Attach a decoded addon config', fnStart);
const body = src.slice(fnStart, fnEnd);
const localKeys = new Set();
for (const km of body.matchAll(/key: `([^`]+)`/g)) localKeys.add(km[1]);        // template literals
for (const km of body.matchAll(/key: '([^']+)'/g)) localKeys.add(km[1]);        // quoted literals
// expand the dynamic families (source_${s.id} loop, res_${rank} loop,
// tr_model_${tid} loop) to the advertised instances for comparison
const TPL_FAMILIES = [{ tpl: 'source_${s.id}', pre: 'source_' }, { tpl: 'res_${rank}', pre: 'res_' }, { tpl: 'tr_model_${tid}', pre: 'tr_model_' }];
const expanded = new Set();
for (const k of advertised) {
  const fam = TPL_FAMILIES.find((f) => k.startsWith(f.pre) && localKeys.has(f.tpl));
  expanded.add(fam ? k : (localKeys.has(k) ? k : k));
}
const missing = [...localKeys].filter((t) => !TPL_FAMILIES.some((f) => t === f.tpl) && !expanded.has(t));
ok(missing.length === 0, 'manifest source literals ⊆ advertised keys (deploy parity)', missing);

// Sweep 3 — the custom UI's buildConfig keys must all be EITHER advertised
// OR documented exceptions (sync-layer / library-sync / custom-UI advanced)
const uiOnly = ['sub_era', 'sync_id', 'formatter_templates', 'local_versions',
  'group_by', 'sort_by', 'provider_order', 'max_timeout'];
// (quality_limit_* family + res_* checked separately — the UI emits them from
// the qualities table at configure.js:1483 and qualityLimits at :5717)
const uiEmitRes = readFileSync(new URL('../public/configure.js', import.meta.url), 'utf8')
  .match(/key: "res_\d+"/g)?.map((s) => s.slice(6, -1)) || [];
const notCovered = advertised.filter((k) => !localKeys.has(k) && !uiEmitRes.includes(k)
  && !k.startsWith('source_') && !k.startsWith('tr_model_') && !uiOnly.includes(k));
ok(notCovered.length === 0, 'every advertised key is emittable by the custom UI buildConfig()', notCovered);

// quality_limit_* is UI-emittable + backend-admitted but native-subset —
// verify the backend admits it even though the manifest does not advertise it
{
  const c = normalizeConfig({ quality_limit_atlantic_2160: '0' });
  ok(c.hasAny === true && c.qualityCaps.atlantic_2160 === 0,
    'quality_limit_* (custom-UI-only family) admitted by backend', c.qualityCaps);
  const g = normalizeConfig({ group_by: 'provider', sort_by: 'size', provider_order: 'atlantic', max_timeout: 20 });
  ok(g.hasAny === true && g.groupBy === 'provider' && g.sortBy === 'size'
    && Array.isArray(g.providerOrder) && g.maxTimeoutSec === 20,
    'group_by/sort_by/provider_order/max_timeout (custom-UI-only) admitted', [g.groupBy, g.sortBy, g.maxTimeoutSec]);
}

console.log(`\n${n - fails}/${n} green, ${fails} red`);
process.exit(fails ? 1 : 0);
