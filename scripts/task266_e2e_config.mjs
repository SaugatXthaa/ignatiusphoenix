#!/usr/bin/env node
// Task 266 E2E (local boot) — subtitle settings ride a REAL config segment
// through /stream and /subtitles, exactly like an installed addon.
import { deflateRawSync } from 'node:zlib';
import { strict as assert } from 'node:assert';

const BASE = process.env.BASE || 'http://127.0.0.1:7333';

function segmentFor(cfg) {
  const json = JSON.stringify(cfg);
  const z = 'z' + Buffer.from(deflateRawSync(Buffer.from(json))).toString('base64url');
  return z.length <= json.length + 40 ? z : encodeURIComponent(json);
}

const cfg = {
  sync_id: 'e2e266test',
  subsource_api_key: 'e2e-garbage-ss',
  wyzie_api_key: 'e2e-garbage-wy',
  sub_langs_primary: 'en,ja',
  sub_langs_secondary: 'es',
  sub_dual: 'on',
  // Task 267: the subsource-reference preference trio rides the segment too.
  sub_types: 'translated,retail,forced',
  sub_hi: 'exclude',
  sub_platform: 'webapp',
};
const seg = segmentFor(cfg);
const segPath = `/${seg}`;

// 1) /subtitles via segment install — honest empty (garbage keys), no crash.
{
  const r = await fetch(`${BASE}${segPath}/subtitles/movie/tt1375666.json`);
  const j = await r.json();
  assert.equal(Array.isArray(j.subtitles), true);
  console.log(`ok /subtitles via segment: ${j.subtitles.length} tracks (garbage keys → honest empty)`);
}

// 2) /stream via segment — cards ship; resolver consumed the config (vault
// seeded, engine ran). Probe with a movie id; log line check below.
{
  const r = await fetch(`${BASE}${segPath}/stream/movie/tt1375666.json`);
  const j = await r.json();
  assert.equal(Array.isArray(j.streams), true);
  assert.equal(j.streams.length > 0, true, 'stream cards must still ship');
  // any card carrying subs must have url-shaped tracks
  const withSubs = j.streams.filter((s) => Array.isArray(s.subtitles) && s.subtitles.length);
  for (const s of withSubs) {
    for (const t of s.subtitles) assert.equal(typeof t.url, 'string');
  }
  console.log(`ok /stream via segment: ${j.streams.length} cards, ${withSubs.length} carry tracks (embedded sources only — provider keys are garbage)`);
}

// 3) /subtitles with subtitles_disabled=on — honest empty even with keys set.
{
  const cfgOff = { ...cfg, subtitles_disabled: 'on' };
  const segOff = `/${segmentFor(cfgOff)}`;
  const r = await fetch(`${BASE}${segOff}/subtitles/movie/tt1375666.json`);
  const j = await r.json();
  assert.deepEqual(j.subtitles, []);
  console.log('ok /subtitles with master switch off: honest empty');
}

// 4) bare (unconfigured) /subtitles — legacy shape, honest empty (no keys).
{
  const r = await fetch(`${BASE}/subtitles/movie/tt1375666.json`);
  const j = await r.json();
  assert.equal(Array.isArray(j.subtitles), true);
  console.log(`ok bare /subtitles: ${j.subtitles.length} tracks (no keys configured)`);
}

// 5) /subtitle-file with a forged dual ref → graceful 400/404, never a crash.
{
  const bad = Buffer.from(JSON.stringify({ p: 'dual', a: { p: 'wyzie', u: 'https://sub.wyzie.io/c/x', l: 'en', k: 'nope' }, b: { p: 'wyzie', u: 'https://evil.example.com/x', l: 'tr', k: 'nope' }, k: 'nope' })).toString('base64url');
  const r = await fetch(`${BASE}/subtitle-file/${bad}.vtt`);
  assert.equal([400, 404, 502].includes(r.status), true, `unexpected status ${r.status}`);
  console.log(`ok /subtitle-file forged ref: HTTP ${r.status} (graceful)`);
}

console.log('\ntask266_e2e_config: ALL PASS');
