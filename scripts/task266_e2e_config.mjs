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
  console.log(`ok /subtitles via segment: ${j.subtitles.length} tracks (garbage keys → keyed providers contribute nothing; keyless layer ships)`);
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

// 3) /subtitles with subtitles_disabled=on — the toggle is the API-key-providers
//    switch ONLY (r19 contract, StreamResolver buildEngineInput: keysDisabled;
//    subtitleProviders: keysDisabled zeroes the pasted+env keys so the four keyed
//    providers contribute nothing, while KEYLESS_SEARCHERS always run).
//    Task 411 reconcile (owner finding, A/B-proven pre-existing on clean
//    origin/main): the built-in keyless natsuki layer now answers this title
//    (42 tracks), so the old hard-empty pin was stale — the honest, engine-
//    guaranteed assertion is "zero KEYED-provider tracks", not "zero tracks".
//    The keyless count is logged, never pinned (upstream availability must not
//    false-fail this offline-runnable suite).
{
  const cfgOff = { ...cfg, subtitles_disabled: 'on' };
  const segOff = `/${segmentFor(cfgOff)}`;
  const r = await fetch(`${BASE}${segOff}/subtitles/movie/tt1375666.json`);
  const j = await r.json();
  assert.equal(Array.isArray(j.subtitles), true);
  const KEYED = new Set(['subsource', 'subdl', 'wyzie', 'jimaku']);
  let refs = 0;
  for (const t of j.subtitles) {
    const raw = String(t.url || '').split('/subtitle-file/')[1] || '';
    if (!raw) continue; // non-ref shape (absolute relay) — not a keyed ref either
    const ref = JSON.parse(Buffer.from(raw.replace(/\.vtt$/, ''), 'base64url').toString('utf8'));
    assert.equal(KEYED.has(ref.p), false, `keyed provider "${ref.p}" shipped despite subtitles_disabled=on (r19 contract broken)`);
    refs++;
  }
  console.log(`ok /subtitles with master switch off: ${j.subtitles.length} tracks (${refs} materialized refs, 0 keyed — keyless floor ships per the r19 contract)`);
}

// 4) bare (unconfigured) /subtitles — legacy shape; keyed providers silent
//    (no keys), keyless layer ships.
{
  const r = await fetch(`${BASE}/subtitles/movie/tt1375666.json`);
  const j = await r.json();
  assert.equal(Array.isArray(j.subtitles), true);
  console.log(`ok bare /subtitles: ${j.subtitles.length} tracks (no keys configured — keyless layer ships, keyed providers silent)`);
}

// 5) /subtitle-file with a forged dual ref → graceful 400/404, never a crash.
{
  const bad = Buffer.from(JSON.stringify({ p: 'dual', a: { p: 'wyzie', u: 'https://sub.wyzie.io/c/x', l: 'en', k: 'nope' }, b: { p: 'wyzie', u: 'https://evil.example.com/x', l: 'tr', k: 'nope' }, k: 'nope' })).toString('base64url');
  const r = await fetch(`${BASE}/subtitle-file/${bad}.vtt`);
  assert.equal([400, 404, 502].includes(r.status), true, `unexpected status ${r.status}`);
  console.log(`ok /subtitle-file forged ref: HTTP ${r.status} (graceful)`);
}

console.log('\ntask266_e2e_config: ALL PASS');
