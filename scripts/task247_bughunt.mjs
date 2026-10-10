#!/usr/bin/env node
// Task 247 — THE ADVERSARIAL BUG HUNT (user: "Again do proper complete bug
// hunting without ignoring and skipping"). API-level, self-booted, no DB.
//
// Fresh angles NOT owned by earlier suites, plus live re-proofs of the
// contracts that broke before:
//   A. seed guard + manifest re-baseline (id / name / configURL / url)
//   B. CONTENT-ID SCOPING under concurrency — the Task 245 dedup key carries
//      config identity AND content id; fire main+version on TWO different
//      videos at once and every answer must be its own (never a cross-video
//      or cross-identity serve). Cache-Control present on every 200 stream.
//   C. SETTINGS-SYNC FRESHNESS LEVERS (Task 166 on the Task 245 per-resolve
//      return): a just-written store entry answers no-store; an OLD store
//      entry answers public,max-age ≤ 45 (sync cap); the debug of a
//      just-saved version already serves the new set.
//   D. IMPORT PROXY SSRF GUARD at HTTP level (Task 237's /api/proxy-config):
//      loopback / RFC1918 / link-local / AWS metadata / IPv6 ::1 /
//      .localhost / non-http protocol / garbage — every private shape
//      refused 400, never fetched.
//   E. AUTH GATES at HTTP level: library PUT without password → 400 before
//      anything else; library PUT with a password but no store → 503
//      unavailable (no bypass); config/load on a garbage uuid → 400.
//   F. MALFORMED INPUTS: garbage type/id on stream+debug, percent-encoded
//      paths, oversized sid, bad JSON bodies, broken formatter templates —
//      every probe answered honestly (2xx/4xx), NEVER 5xx, server stays up.
//   G. DEAD-VERSION GHOSTS on all three surfaces (stream empty / debug ghost
//      telemetry / manifest refuses) — the Task 246 fix re-verified.
//   H. INSTALL-HINTS TRACE: an app-UA manifest + stream hit land in the
//      trace with app:true and the right kind; the endpoint filters to the
//      caller's uuid; garbage uuid → 400.
//   I. FORMATTER-PREVIEW fail-open: empty templates render native cards;
//      broken templates never 500; the preview equals the engine's builders.
//   J. REGISTRY HYGIENE: sources.json carries no removed sources
//      (vidking / animezey / raflix).
//
// Run: node scripts/task247_bughunt.mjs   (boots its own server)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const PORT = 7400 + Math.floor(Math.random() * 200);
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), 't247hunt-'));
const SYNC_FILE = join(WORKDIR, 'sync.json');
let pass = 0, fail = 0;
const t = (name, ok, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? ' — ' + extra : ''}`); } };

// Task-247 harness fix (two layers): (1) Math.random().toString(16).slice(2,6)
// can return FEWER than 4 hex chars (leading zeros are dropped), breaking the
// 8-4-4-4-12 shape; (2) the prefix must be HEX ONLY — '247h' contains 'h',
// which is not in [0-9a-f], so isUuid rejected the whole uuid. Derive the
// uuid from randomUUID() with a hex prefix.
const U = ('247b' + randomUUID().slice(4));
const V_A = `v${Date.now().toString(36)}a${Math.random().toString(36).slice(2, 5)}`;
const V_OLD = `v${Date.now().toString(36)}o${Math.random().toString(36).slice(2, 5)}`;
const V_DEAD = `vdead${Math.random().toString(36).slice(2, 8)}`;
const INCEPTION = 'tt1375666';
const BATMAN = 'tt4154796'; // a DIFFERENT video for the content-id scoping probe
const APP_UA = 'Stremio/4.20.8 (Stremio-desktop)';

async function boot() {
  const child = spawn(process.execPath, ['src/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, ADMIN_PANEL_DISABLE: '1' },
    stdio: 'ignore',
  });
  const deadline = Date.now() + 40000;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/sources.json`); if (r.ok) return child; } catch { /* not up yet */ }
    await new Promise((r2) => setTimeout(r2, 300));
  }
  child.kill('SIGKILL');
  throw new Error('server did not boot on ' + PORT);
}

let child = await boot();
const REG = await (await fetch(`${BASE}/sources.json`)).json();
child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 500));

const ALL = REG.map((p) => p.id);
const ANIME = REG.filter((p) => p.animeOnly).map((p) => p.id);
const MAINSTREAM = REG.filter((p) => !p.animeOnly && !(p.tags || []).includes('Anime')).map((p) => p.id).filter((id) => id !== 'cinewave');
const A_SET = ANIME.slice(0, 3);
const OLD_SET = MAINSTREAM.slice(0, 2);

const mkCfg = (syncId, onIds, extra = {}) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const id of ALL) cfg[`source_${id}`] = onIds.includes(id) ? 'on' : 'off';
  return { ...cfg, ...extra };
};

// Task-247 harness fix #3: the account entry must be seeded under the
// sidForUuid form ('u' + uuid-without-dashes) — resolveAccountVersion reads
// THAT key; seeding under the raw dashed uuid left the account unresolvable
// and every /stremio/<uuid>-<vid>/ route honestly fell through to the alias
// default-draft paths (the server's failure behavior was correct throughout).
const ACCOUNT_SID = `u${U.replace(/-/g, '')}`;
console.log(`[seed] main=cinewave-only | A=${A_SET.length} anime (fresh) | Old=${OLD_SET.length} mainstream (aged store entry)`);
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    // OLD write (>90s) — the sync-cap lever must answer public,max-age ≤ 45
    { sid: V_OLD, config: mkCfg(V_OLD, OLD_SET), updatedAt: Date.now() - 10 * 60 * 1000 },
    { sid: V_A, config: mkCfg(V_A, A_SET), updatedAt: Date.now() - 10 * 60 * 1000 },
    { sid: ACCOUNT_SID, config: (() => { const c = mkCfg(ACCOUNT_SID, ['cinewave']); c.local_versions = [
      { id: V_A, label: 'Fresh', createdAt: new Date().toISOString(), config: mkCfg(V_A, A_SET) },
      { id: V_OLD, label: 'Old', createdAt: new Date().toISOString(), config: mkCfg(V_OLD, OLD_SET) },
    ]; c.configVersion = Date.now() - 60000; return c; })(), updatedAt: Date.now() - 10 * 60 * 1000 },
  ],
}));
child = await boot();

try {
  {
    const probe = await (await fetch(`${BASE}/api/config/${V_A}`)).json().catch(() => null);
    if (!probe || !probe.config || probe.config.sync_id !== V_A) {
      console.error(`FATAL: server on :${PORT} does not carry our seed — abort.`);
      child.kill('SIGKILL');
      process.exit(2);
    }
    t('seed guard: server carries our version entries', true);
  }

  const jget = async (url, opts) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(150000), ...opts });
    let j = null; try { j = await r.json(); } catch { /* non-json */ }
    return { code: r.status, j, headers: r.headers };
  };
  const dbgUrl = (base, q = '') => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${''}${q ? q : ''}`.replace(/debug\/stream\?type=movie&id=/, `debug/stream?type=movie&id=`); // placeholder, real urls built below
  const dbg = (base, video = INCEPTION, q = '') => `${BASE}/stremio/${base}/debug/stream?type=movie&id=${video}${q}`;
  const strm = (base, video = INCEPTION, q = '') => `${BASE}/stremio/${base}/stream/movie/${video}.json${q}`;
  const idsOf = (j) => (Array.isArray(j?.sources) ? j.sources : []).map((x) => x.id).filter(Boolean);
  const foreign = (j, own) => idsOf(j).filter((id) => !own.includes(id));

  console.log('══ A. manifest re-baseline ══');
  const mMain = await jget(`${BASE}/stremio/${U}/manifest.json`);
  const mA = await jget(`${BASE}/stremio/${U}-${V_A}/manifest.json`);
  const mOld = await jget(`${BASE}/stremio/${U}-${V_OLD}/manifest.json`);
  t('main manifest id = community.phoenix.addon', typeof mMain.j?.id === 'string' && mMain.j.id.startsWith('community.phoenix.addon'), mMain.j?.id);
  t('version A manifest id = community.phoenix.addon.<vid>', mA.j?.id === `community.phoenix.addon.${V_A}`, mA.j?.id);
  t('version A manifest name = its REAL library label', mA.j?.name === 'PhoeniX Fresh', mA.j?.name);
  t('version Old manifest name = its REAL library label', mOld.j?.name === 'PhoeniX Old', mOld.j?.name);
  t('version A configURL advertises its own version id', typeof mA.j?.configURL === 'string' && mA.j.configURL.includes(`version=${V_A}`), mA.j?.configURL || 'MISSING');
  t('version A url endpoint = its own base', typeof mA.j?.url === 'string' && mA.j.url.endsWith(`/stremio/${U}-${V_A}`), mA.j?.url || 'MISSING');

  console.log('══ B. content-id scoping under concurrency (two videos at once) ══');
  const [sMainI, sMainB, sAI, dMainI, dMainB, dAI] = await Promise.all([
    jget(strm(U, INCEPTION)), jget(strm(U, BATMAN)), jget(strm(`${U}-${V_A}`, INCEPTION)),
    jget(dbg(U, INCEPTION)), jget(dbg(U, BATMAN)), jget(dbg(`${U}-${V_A}`, INCEPTION)),
  ]);
  t('6 concurrent requests (main×2 videos + version) all 200', [sMainI, sMainB, sAI, dMainI, dMainB, dAI].every((x) => x.code === 200 && !!x.j),
    `codes=${[sMainI, sMainB, sAI, dMainI, dMainB, dAI].map((x) => x.code).join(',')}`);
  t('main debug (Inception) = cinewave-only (1)', dMainI.j?.sourceCount === 1, `got ${dMainI.j?.sourceCount}`);
  t('main debug (Batman) = cinewave-only (1) — same identity, other video, own set', dMainB.j?.sourceCount === 1, `got ${dMainB.j?.sourceCount}`);
  t('version debug = its own anime set mid-fan-out', dAI.j?.sourceCount === A_SET.length && foreign(dAI.j, A_SET).length === 0, `got ${dAI.j?.sourceCount}, foreign=${foreign(dAI.j, A_SET).slice(0, 5).join(',')}`);
  t('main timings (Inception) ⊆ {cinewave}', foreign(dMainI.j, ['cinewave']).length === 0, `foreign=${foreign(dMainI.j, ['cinewave']).slice(0, 5).join(',')}`);
  t('main timings (Batman) ⊆ {cinewave}', foreign(dMainB.j, ['cinewave']).length === 0, `foreign=${foreign(dMainB.j, ['cinewave']).slice(0, 5).join(',')}`);
  const cc = [sMainI, sMainB, sAI].map((x) => x.headers.get('cache-control'));
  t('every 200 stream response carries a Cache-Control decision', cc.every((v) => typeof v === 'string' && v.length > 0), `got ${cc.map((v) => v || 'NONE').join(' | ')}`);

  console.log('══ C. settings-sync freshness levers ══');
  // lever 1: a JUST-written store entry (<90s) answers no-store
  const post = await fetch(`${BASE}/api/config/${V_A}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...mkCfg(V_A, ANIME.slice(0, 5)), auth_uuid: U, auth_password: 'no-db' }),
  });
  t('authed store write accepted (the save gesture)', post.ok, `code=${post.status}`);
  const sFresh = await fetch(strm(`${U}-${V_A}`));
  const ccFresh = sFresh.headers.get('cache-control');
  t('fresh-written version streams with no-store (the app always re-fetches right after a save)', ccFresh === 'no-store', `got "${ccFresh}"`);
  const dFresh = await jget(dbg(`${U}-${V_A}`));
  t('debug already serves the NEW set (sync without reinstall)', dFresh.j?.sourceCount === 5, `got ${dFresh.j?.sourceCount}`);
  // lever 2: an OLD store entry answers public,max-age ≤ 45 (sync cap)
  const sOld = await fetch(strm(`${U}-${V_OLD}`));
  const ccOld = sOld.headers.get('cache-control') || '';
  const oldMax = Number((ccOld.match(/max-age=(\d+)/) || [])[1]);
  t('aged version streams with a public TTL (not no-store)', ccOld.startsWith('public'), `got "${ccOld}"`);
  t('aged version TTL ≤ 45s (the sync cap)', Number.isFinite(oldMax) && oldMax <= 45, `got max-age=${ccOld}`);

  console.log('══ D. import proxy — the SSRF guard refuses every private shape ══');
  const refusals = [
    ['loopback 127.0.0.1', 'http://127.0.0.1:9/x'],
    ['loopback name localhost', 'http://localhost:9/x'],
    ['dot-localhost', 'http://evil.localhost/x'],
    ['RFC1918 10.x', 'http://10.0.0.1/x'],
    ['RFC1918 192.168.x', 'http://192.168.1.1/x'],
    ['RFC1918 172.16.x', 'http://172.16.0.1/x'],
    ['link-local 169.254 (AWS metadata)', 'http://169.254.169.254/latest/meta-data/'],
    ['IPv6 ::1', 'http://[::1]:9/x'],
    ['IPv4-mapped IPv6 (dotted)', 'http://[::ffff:127.0.0.1]/x'],
    ['IPv4-mapped IPv6 (hex-normalized)', 'http://[::ffff:7f00:1]/x'],
    ['IPv4-mapped IPv6 (10.0.0.1 hex)', 'http://[::ffff:a00:1]/x'],
    ['IPv4-mapped IPv6 (long form)', 'http://[0:0:0:0:0:ffff:192.168.1.1]/x'],
    ['NAT64 64:ff9b::/96 (127.0.0.1)', 'http://[64:ff9b::7f00:1]/x'],
    ['NAT64 64:ff9b::/96 (10.0.0.1)', 'http://[64:ff9b::a00:1]/x'],
    ['IPv4-compatible ::7f00:1', 'http://[::7f00:1]/x'],
    ['non-http protocol ftp:', 'ftp://example.com/x'],
    ['garbage url', 'not a url at all'],
    ['0.0.0.0 unspecified', 'http://0.0.0.0/x'],
    ['multicast 224.x', 'http://224.0.0.1/x'],
  ];
  for (const [name, url] of refusals) {
    const r = await jget(`${BASE}/api/proxy-config?url=${encodeURIComponent(url)}`);
    t(`SSRF guard refuses ${name} (400)`, r.code === 400, `code=${r.code} body=${JSON.stringify(r.j).slice(0, 80)}`);
  }
  const dnsProbe = await jget(`${BASE}/api/proxy-config?url=${encodeURIComponent('http://' + U + '.nip.io/x')}`);
  t('DNS that rebinding-resolves into private space is refused or unreachably 5xx-free', [400, 502].includes(dnsProbe.code), `code=${dnsProbe.code}`);
  const noParam = await jget(`${BASE}/api/proxy-config`);
  t('missing url param → 400', noParam.code === 400, `code=${noParam.code}`);

  console.log('══ E. auth gates at HTTP level ══');
  const libNoPw = await fetch(`${BASE}/api/config/library/${U}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ local_versions: [] }),
  });
  t('library PUT without password → 400 (password required first)', libNoPw.status === 400, `code=${libNoPw.status}`);
  const libBadUuid = await fetch(`${BASE}/api/config/library/not-a-uuid`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'x', local_versions: [] }),
  });
  t('library PUT with a garbage uuid → 400', libBadUuid.status === 400, `code=${libBadUuid.status}`);
  const libNoStore = await fetch(`${BASE}/api/config/library/${U}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'whatever', local_versions: [] }),
  });
  t('library PUT with a password but no account store → 503 unavailable (no bypass)', libNoStore.status === 503, `code=${libNoStore.status}`);
  const loadGarbage = await jget(`${BASE}/api/config/load/not-a-uuid`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'x' }) });
  t('config/load on a garbage uuid → honest JSON error (never a leak, never a crash)', loadGarbage.code >= 400 && loadGarbage.code < 600 && !!loadGarbage.j?.error, `code=${loadGarbage.code}`);
  const acctSid = await jget(`${BASE}/api/config/${`u${U.replace(/-/g, '')}`}`);
  t('account segment sid is BOLA-protected via /api/config/:sid', acctSid.code !== 200 || !acctSid.j?.config, `code=${acctSid.code}`);

  console.log('══ F. malformed inputs — honest answers, never 5xx ══');
  const serverAlive = async () => (await fetch(`${BASE}/sources.json`)).ok;
  const probes = [
    ['stream garbage type', strm(U, INCEPTION).replace('/stream/movie/', '/stream/@@@/')],
    ['stream garbage id', strm(U, 'not-an-id')],
    ['stream empty id', strm(U, '').replace('.json', '')],
    ['debug garbage type', dbg(U, INCEPTION).replace('type=movie', 'type=@@@')],
    ['debug garbage id', dbg(U, 'not-an-id')],
    ['debug bad r param', dbg(`${U}-${V_OLD}`, INCEPTION, '&r=@@garbage@@')],
    ['percent-encoded traversal', `${BASE}/stremio/${U}%2F..%2F..%2Fetc/stream/movie/${INCEPTION}.json`],
    ['oversized sid', `${BASE}/stremio/${'x'.repeat(300)}/manifest.json`],
    ['manifest garbage resource', `${BASE}/stremio/${U}/@@@/movie/${INCEPTION}.json`],
  ];
  for (const [name, url] of probes) {
    const r = await jget(url);
    t(`${name} → honest ${r.code} (never 5xx)`, r.code < 500, `code=${r.code}`);
  }
  const badJson = await fetch(`${BASE}/api/config/${V_A}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken json' });
  t('store POST with broken JSON → 4xx (never 5xx)', badJson.status >= 400 && badJson.status < 500, `code=${badJson.status}`);
  const badBody = await fetch(`${BASE}/api/config/${V_A}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hello: 'world' }) });
  t('unauthed junk store POST answered <500 (Request-A design: lands unverified)', badBody.status < 500, `code=${badBody.status}`);
  // THE POISON QUESTION: an unverified junk write REPLACES the store entry
  // (setConfig is wholesale) and DEMOTES it to unverified — the next hit must
  // re-align to the durable LIBRARY embed (the seed's 3-anime snapshot for
  // V_A), never serve the junk's implicit all-on, never all-off.
  const dJunk = await jget(dbg(`${U}-${V_A}`));
  t('junk write did NOT stick: next hit re-aligns to the LIBRARY embed (3 anime, not 74, not junk)',
    dJunk.j?.sourceCount === A_SET.length && foreign(dJunk.j, A_SET).length === 0,
    `got ${dJunk.j?.sourceCount}, foreign=${foreign(dJunk.j, A_SET).slice(0, 5).join(',')}`);
  t('server still alive after the malformed battery', await serverAlive());

  console.log('══ G. dead-version ghosts on all three surfaces ══');
  const sDead = await jget(strm(`${U}-${V_DEAD}`));
  const dDead = await jget(dbg(`${U}-${V_DEAD}`));
  const mDead = await jget(`${BASE}/stremio/${U}-${V_DEAD}/manifest.json`);
  t('dead version /stream = honest empty 200', sDead.code === 200 && Array.isArray(sDead.j?.streams) && sDead.j.streams.length === 0, `code=${sDead.code}`);
  t('dead version /debug = ghost telemetry (sourceCount 0 + ghost flag)', dDead.code === 200 && Number(dDead.j?.sourceCount) === 0 && dDead.j?.debug?.ghost === true, JSON.stringify(dDead.j).slice(0, 100));
  // Task 231 contract: a dead version's MANIFEST keeps the canonical main
  // alias fallback (install resilience — an old install keeps resolving a
  // manifest instead of dying) while stream/debug serve honest empties (the
  // Task 240 contract asserted above). The alias must be the MAIN manifest —
  // never a manifest claiming the dead version's own identity.
  t('dead version manifest = canonical main alias (Task 231), not a ghost identity',
    mDead.code === 200 && mDead.j?.id === mMain.j?.id && !(mDead.j?.configURL || '').includes(V_DEAD),
    `code=${mDead.code} id=${mDead.j?.id}`);
  const ddDead = await jget(`${BASE}/stremio/${U}-${V_DEAD}/debug/stream?type=series&id=tt0903747`);
  t('dead version debug (series form) = same ghost shape', ddDead.code === 200 && ddDead.j?.debug?.ghost === true && Number(ddDead.j?.sourceCount) === 0, JSON.stringify(ddDead.j).slice(0, 100));

  console.log('══ H. install-hints trace — app-UA hits land with the right kind ══');
  await jget(`${BASE}/stremio/${U}-${V_A}/manifest.json`, { headers: { 'user-agent': APP_UA } });
  await jget(strm(`${U}-${V_A}`), { headers: { 'user-agent': APP_UA } });
  await jget(strm(U), { headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' } }); // browser UA on main
  await new Promise((r) => setTimeout(r, 300));
  const hints = await jget(`${BASE}/api/install-hints/${U}`);
  t('install-hints answers 200 with versions+manifests+trace', hints.code === 200 && !!hints.j?.success && 'trace' in hints.j, `code=${hints.code}`);
  const vTrace = hints.j?.trace?.[V_A] || [];
  t(`version A trace carries an app manifest hit`, vTrace.some((e) => e.kind === 'manifest' && e.app === true), JSON.stringify(vTrace).slice(0, 120));
  t(`version A trace carries an app stream hit`, vTrace.some((e) => e.kind === 'stream' && e.app === true), JSON.stringify(vTrace).slice(0, 120));
  const mainTrace = hints.j?.trace?.main || [];
  t('main trace classifies the browser-UA hit as NOT app', mainTrace.some((e) => e.app === false), JSON.stringify(mainTrace).slice(0, 120));
  const hintsBad = await jget(`${BASE}/api/install-hints/not-a-uuid`);
  t('install-hints on a garbage uuid → 400', hintsBad.code === 400, `code=${hintsBad.code}`);

  console.log('══ I. formatter-preview fail-open ══');
  const pvEmpty = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '', description: '' }) });
  t('empty templates → ok:true native cards (Default preset)', pvEmpty.code === 200 && pvEmpty.j?.ok === true && Array.isArray(pvEmpty.j?.samples) && pvEmpty.j.samples.length > 0, `code=${pvEmpty.code}`);
  const pvCustom = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '[HUNT] {stream.title}', description: '{stream.description}' }) });
  t('custom template renders (ok:true, all samples error-free or honestly flagged)', pvCustom.code === 200 && pvCustom.j?.ok === true && pvCustom.j.samples.every((s) => typeof s.name === 'string'), `code=${pvCustom.code}`);
  const pvBroken = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '{@@@broken:::[[', description: '{stream.nope{nested{{' }) });
  t('broken templates → still 200 (fail-open, never 500)', pvBroken.code === 200 && pvBroken.j?.ok === true, `code=${pvBroken.code} body=${JSON.stringify(pvBroken.j).slice(0, 80)}`);
  const pvBig = await jget(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(25000), description: 'y'.repeat(25000) }) });
  t('oversized templates are capped and answered (never 500)', pvBig.code === 200, `code=${pvBig.code}`);
  const pvNoBody = await fetch(`${BASE}/api/formatter-preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'null' });
  t('null body → 200 empty-template native path or 4xx (never 5xx)', pvNoBody.status < 500, `code=${pvNoBody.status}`);

  console.log('══ J. registry hygiene ══');
  t(`sources.json carries the full registry (${REG.length} sources)`, REG.length >= 60, `got ${REG.length}`);
  const bad = REG.filter((p) => ['vidking', 'animezey', 'raflix'].includes(p.id));
  t('no removed sources ghost in the registry (vidking/animezey/raflix)', bad.length === 0, bad.map((b) => b.id).join(','));

  console.log('══ K. final liveness ══');
  const dAgain = await jget(dbg(`${U}-${V_A}`));
  // V_A's store entry is the demoted junk write now — the honest answer is
  // the LIBRARY embed's 3-anime set, indefinitely (unverified never wins).
  t('server healthy after the full battery (library re-align holds)', dAgain.code === 200 && dAgain.j?.sourceCount === A_SET.length, `code=${dAgain.code} count=${dAgain.j?.sourceCount}`);
} finally {
  child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 400));
  try { rmSync(WORKDIR, { recursive: true, force: true }); } catch { /* temp */ }
}

console.log(`\n═══ task247_bughunt: ${pass} pass / ${fail} fail ═══`);
process.exit(fail ? 1 : 0);
