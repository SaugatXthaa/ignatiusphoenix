#!/usr/bin/env node
// Task 192 — UUID credential accounts e2e (AIOMetadata-parity contract on Neon).
// Phase 1 (`--phase1`): save/load/update/is-trusted/addon-info contract, wrong
//   password 401s, missing-password 400s, 409 CONFIG_CHANGED stale-save guard,
//   configSync bridge (account sid queryable), config APPLY through the
//   /<uuid>/stream route (REPLACE semantics → all-off config = empty stream)
//   and /stremio/<uuid>/stream alias.
// Phase 2 (`--phase2`): after a cold process restart with the /tmp store wiped,
//   the account's stream URL must REHYDRATE its config from Neon (formatter
//   marker + source whitelist from the phase-1 update still applied).
import fs from 'fs';

const BASE = process.env.BASE || 'http://127.0.0.1:7322';
const STATE = '/home/z/my-project/phoenix-analysis/scripts/task192_state.json';
const phase = process.argv.includes('--phase2') ? 2 : 1;

let pass = 0, fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
async function j(method, path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90000),
  });
  let json = null;
  try { json = await r.json(); } catch { /* non-json */ }
  return { status: r.status, json };
}

const CONFIG_V1 = { formatter_name: 'TEST', formatter_description: 'account e2e marker' };
const CONFIG_V2 = { formatter_name: 'TEST2', source_castle: 'on' };

if (phase === 1) {
  console.log('=== PHASE 1: account contract + config apply ===');

  // addon-info (AIOMetadata shape)
  const info = await j('GET', '/api/config/addon-info');
  ok('addon-info shape', info.status === 200 && info.json?.success === true
    && typeof info.json?.requiresAddonPassword === 'boolean' && typeof info.json?.version === 'string',
    `v=${info.json?.version}`);

  // save without password → 400
  const noPw = await j('POST', '/api/config/save', { config: CONFIG_V1 });
  ok('save w/o password 400', noPw.status === 400 && /Password is required/.test(noPw.json?.error || ''));

  // save → uuid + installUrl
  const t0 = Date.now();
  const save = await j('POST', '/api/config/save', { config: CONFIG_V1, password: 'e2epass1' });
  const saveMs = Date.now() - t0;
  const uuid = save.json?.userUUID;
  ok('save → success + uuid', save.status === 200 && save.json?.success === true && /^[0-9a-f-]{36}$/.test(uuid || ''),
    `${saveMs}ms (bcrypt12+tls)`);
  ok('save installUrl shape', /\/stremio\/[0-9a-f-]{36}\/manifest\.json$/.test(save.json?.installUrl || ''),
    save.json?.installUrl);
  ok('save configVersion set', Number(save.json?.configVersion) > 0);

  // re-save with same uuid → 'updated' message (AIOMetadata upsert contract)
  const resave = await j('POST', '/api/config/save', { config: CONFIG_V1, password: 'e2epass1', userUUID: uuid });
  ok('re-save same uuid upserts', resave.status === 200 && /updated/i.test(resave.json?.message || ''));

  // load contract
  const badLoad = await j('POST', `/api/config/load/${uuid}`, { password: 'WRONG' });
  ok('load wrong password 401', badLoad.status === 401 && badLoad.json?.error === 'Invalid UUID or password');
  const noPwLoad = await j('POST', `/api/config/load/${uuid}`, {});
  ok('load w/o password 400', noPwLoad.status === 400 && /Password is required/.test(noPwLoad.json?.error || ''));
  const load = await j('POST', `/api/config/load/${uuid}`, { password: 'e2epass1' });
  ok('load → config roundtrip', load.status === 200 && load.json?.success === true
    && load.json?.config?.formatter_name === 'TEST' && load.json?.userUUID === uuid);
  ok('load embeds configHash + version', typeof load.json?.config?.configHash === 'string'
    && load.json?.config?.configHash.length === 16 && Number(load.json?.config?.configVersion) > 0);
  ok('load installUrl matches', load.json?.installUrl === save.json?.installUrl);

  // update contract
  const badUpd = await j('PUT', `/api/config/update/${uuid}`, { config: CONFIG_V2, password: 'WRONG' });
  ok('update wrong password 401', badUpd.status === 401 && badUpd.json?.error === 'Invalid UUID or password');
  const upd = await j('PUT', `/api/config/update/${uuid}`, { config: CONFIG_V2, password: 'e2epass1' });
  ok('update → success + newer version', upd.status === 200 && Number(upd.json?.configVersion) > save.json.configVersion);
  const baseVersion = upd.json.configVersion;

  // stale-save guard (multi-device conflict detection)
  const stale = await j('PUT', `/api/config/update/${uuid}`, { config: CONFIG_V1, password: 'e2epass1', baseVersion: baseVersion - 1 });
  ok('stale update 409 CONFIG_CHANGED', stale.status === 409 && stale.json?.code === 'CONFIG_CHANGED');
  const forced = await j('PUT', `/api/config/update/${uuid}`, { config: CONFIG_V2, password: 'e2epass1', baseVersion: baseVersion - 1, force: true });
  ok('forced update ok', forced.status === 200);

  // is-trusted (save always trusts — AIOMetadata contract)
  const trust = await j('GET', `/api/config/is-trusted/${uuid}`);
  ok('is-trusted true after save', trust.status === 200 && trust.json?.trusted === true
    && trust.json?.requiresAddonPassword === false);
  const unknownTrust = await j('GET', '/api/config/is-trusted/11111111-2222-3333-4444-555555555555');
  ok('is-trusted unknown → false', unknownTrust.status === 200 && unknownTrust.json?.trusted === false);

  // configSync bridge: account sid holds the account config
  const sid = 'u' + uuid.replace(/-/g, '');
  const bridged = await j('GET', `/api/config/${sid}`);
  ok('account bridged into sync store', bridged.status === 200 && bridged.json?.ok === true
    && bridged.json?.config?.formatter_name === 'TEST2');

  // config APPLY through the account URL — part A on a FRESH V1 account
  // (formatter-only config = no whitelists → full catalog named TEST):
  const save2 = await j('POST', '/api/config/save', { config: CONFIG_V1, password: 'e2epass1' });
  const uuid2 = save2.json?.userUUID;
  const fmtOnly = await j('GET', `/${uuid2}/stream/movie/tt1375666.json`);
  const fmtCards = Array.isArray(fmtOnly.json?.streams) ? fmtOnly.json.streams : [];
  ok('account stream URL applies store config (formatter-only → TEST cards)',
    fmtOnly.status === 200 && fmtCards.length > 0 && fmtCards.every(c => String(c.name || '').startsWith('TEST')),
    `cards=${fmtCards.length} name=${fmtCards[0]?.name || '—'}`);

  // part B on the main account (now V2: castle-only → TEST2 at any height):
  const castle = await j('GET', `/${uuid}/stream/movie/tt1375666.json`);
  const cards = Array.isArray(castle.json?.streams) ? castle.json.streams : [];
  ok('castle-only config delivers cards named TEST2', cards.length > 0 && cards.every(c => String(c.name || '').startsWith('TEST2')),
    `cards=${cards.length} name=${cards[0]?.name || '—'}`);

  // /stremio/<uuid>/... alias form
  const alias = await j('GET', `/stremio/${uuid}/stream/movie/tt1375666.json`);
  const aliasCards = Array.isArray(alias.json?.streams) ? alias.json.streams : [];
  ok('stremio-prefix alias resolves same account', alias.status === 200 && aliasCards.length === cards.length
    && aliasCards.every(c => String(c.name || '').startsWith('TEST2')), `cards=${aliasCards.length}`);

  // per-user manifest (byte-stable Task 130) on both forms
  // Task 193: version expected = the running build's VERSION (read from the
  // base manifest) instead of a hardcoded string that goes stale every bump.
  const baseMan = await j('GET', '/manifest.json');
  const expectVer = baseMan.json?.version;
  const man1 = await j('GET', `/${uuid}/manifest.json`);
  const man2 = await j('GET', `/stremio/${uuid}/manifest.json`);
  ok('uuid manifest serves stable running version', man1.status === 200 && man1.json?.version === expectVer
    && JSON.stringify(man1.json) === JSON.stringify(man2.json), `v=${man1.json?.version}`);

  fs.writeFileSync(STATE, JSON.stringify({ uuid, baseVersion: forced.json.configVersion, at: new Date().toISOString() }));
} else {
  console.log('=== PHASE 2: cold-boot rehydrate from Neon ===');
  const { uuid } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const r = await j('GET', `/${uuid}/stream/movie/tt1375666.json`);
  const cards = Array.isArray(r.json?.streams) ? r.json.streams : [];
  ok('store-wiped cold boot rehydrates account from Neon', r.status === 200 && cards.length > 0
    && cards.every(c => String(c.name || '').startsWith('TEST2')), `cards=${cards.length} name=${cards[0]?.name || '—'}`);
  const load = await j('POST', `/api/config/load/${uuid}`, { password: 'e2epass1' });
  ok('account survives restart (durable in Neon)', load.status === 200 && load.json?.config?.formatter_name === 'TEST2');
}

console.log(`\n=== PHASE ${phase} RESULT: ${pass} pass / ${fail} fail ===`);
process.exit(fail ? 1 : 0);
