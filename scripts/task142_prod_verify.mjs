#!/usr/bin/env node
// Task 142 — PROD verify: the user's imported formatter renders on prod
// (editor preview path) with ZERO fail-open fallbacks, at v=132.
import { readFileSync } from 'fs';
const BASE = process.env.BASE || 'https://ignatiusphoenix-5zrn.onrender.com';

let pass = 0, fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.log(`  ✗ FAIL: ${label}${detail ? ` — ${detail}` : ''}`); }
};

console.log(`waiting for deploy at ${BASE} …`);
let deployed = false;
for (let i = 0; i < 40; i++) {
  try {
    const html = await (await fetch(`${BASE}/configure`, { signal: AbortSignal.timeout(20000) })).text();
    if (html.includes('configure.js?v=132')) { deployed = true; break; }
  } catch { /* restarting */ }
  await new Promise(r => setTimeout(r, 15000));
}
check('deploy live (v=132 assets served)', deployed);
if (!deployed) { console.log('deploy never came up'); process.exit(1); }

const cfg = JSON.parse(readFileSync('/home/z/my-project/upload/formatter (2).json', 'utf8'));
const res = await fetch(`${BASE}/api/formatter-preview`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: cfg.name, description: cfg.description }),
  signal: AbortSignal.timeout(60000),
});
const body = await res.json();
check('preview API 200', res.ok && body.ok !== false, `status ${res.status}`);
const samples = body.samples || [];
check('samples returned', samples.length > 0, `${samples.length}`);

const MARK = /\{(?:stream|addon|source|service|metadata|user|config|debug|tools)\.|invalid_expression|unknown_variableType|unknown_propertyName|unknown_[a-z]+_modifier|cannot_coerce_boolean|unrenderable_list|unable_to_compare/;
let markerCards = 0, descOk = 0;
for (const s of samples) {
  if (MARK.test(s.name || '') || MARK.test(s.description || '')) markerCards++;
  if (s.description && s.description !== (s.description.length ? s.description : '')) {
    // description actually rendered the template: contains the small-caps quality rows or the title row
    if (/ʀᴇᴍᴜx|ʙʟᴜʀᴀʏ|ᴡᴇʙ-ᴅʟ|🎬 /.test(s.description)) descOk++;
  }
}
check('ZERO cards carry engine markers', markerCards === 0, `${markerCards} marked`);
check('descriptions render the user template rows', descOk === samples.length, `${descOk}/${samples.length}`);
const s0 = samples[0] || {};
check('4K Remux card shape', /4K🔥UHD/.test(s0.name || '') && /🎬 /.test(s0.description || ''),
  JSON.stringify({ name: (s0.name || '').slice(0, 60), desc: (s0.description || '').slice(0, 60) }));

console.log(`\ntask142_prod_verify: ${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
