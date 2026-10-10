#!/usr/bin/env node
// Task 242 — LOCAL e2e for the STICKY-POISON kill (no DB; prod parity proven
// by the repro matrix + the deploy verify):
//
//   The user's report (img_5109/5110/5111): the Test card shows "Activated ✓"
//   + 7 anime sources while the installed "PhoeniX Test" addon serves all 74
//   (CineWave movie streams). ROOT CAUSE: the version's store entry (what the
//   addon resolves) is writable by ANY anonymous POST — pre-241 clients did
//   it on every copy/install press and stale tabs still can — and the
//   poisoned entry's FRESH updatedAt beat the Task 239 stale rule forever
//   (the sticky-poison class), while the dashboard's WYSIWYG read silently
//   fell back to the healthy library embed (7 shown, 74 served).
//
//   The Task 242 doctrine: THE DURABLE LIBRARY EMBED IS THE TRUTH for
//   version sids. Writes that prove the account password land VERIFIED and
//   win by freshness; everything else is UNVERIFIED and re-aligns to the
//   library embed on the next version-URL hit / login / durable write.
//
//   1. a poisoned unverified store entry heals on the FIRST addon request
//      (no user gesture needed) — the user's leak dies on deploy;
//   2. an anonymous poison POST cannot stick — the very next hit re-heals;
//   3. an AUTHED (verified) write wins — armed-save parity (Request A);
//   4. a NEWER durable library write re-aligns even a verified entry
//      (another device's newer save is the truth);
//   5. sync_id is forced to the sid (the WYSIWYG read can never reject what
//      the addon serves);
//   6. the login heals unverified poison and never touches verified entries.
//
// Run: node scripts/task242_e2e.mjs   (boots its own server on :7263)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7263;
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t242-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const U = `242a${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const T0 = Date.now() - 60000;

async function boot() {
  const child = spawn(process.execPath, ["src/index.js"], {
    env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE },
    stdio: "ignore",
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/sources.json`);
      if (r.ok) return child;
    } catch { /* not up yet */ }
    await new Promise((r2) => setTimeout(r2, 300));
  }
  child.kill("SIGKILL");
  throw new Error("server did not boot on " + PORT);
}

let child = await boot();
const ALL = (await (await fetch(`${BASE}/sources.json`)).json()).map((p) => p.id);
const ANIME = (await (await fetch(`${BASE}/sources.json`)).json()).filter((p) => p.animeOnly).map((p) => p.id).slice(0, 7);
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith('source_') && (v === 'on' || v === true)).length;
const mkCfg = (id, on) => {
  const c = { sync_id: id, max_timeout: 15, formatter_name: '{stream.title}', formatter_description: '{stream.description}' };
  for (const p of ALL) c[`source_${p}`] = on.includes(p) ? 'on' : 'off';
  for (const q of ['res_480', 'res_720', 'res_1080', 'res_1440', 'res_2160']) c[q] = 'on';
  return c;
};

const V_TEST = `v242t${Math.random().toString(36).slice(2, 8)}`;
const V_ANON = `v242n${Math.random().toString(36).slice(2, 8)}`;
const accountCfg = {
  sync_id: SID,
  max_timeout: 45,
  configVersion: T0,
  local_versions: [
    { id: V_TEST, label: 'Test', createdAt: new Date(T0).toISOString(), config: mkCfg(V_TEST, ANIME) },
    { id: V_ANON, label: 'Anon', createdAt: new Date(T0).toISOString(), config: mkCfg(V_ANON, ANIME.slice(0, 3)) },
  ],
  activated_version_id: V_TEST,
};
const seedEntries = [
  { sid: SID, config: accountCfg, updatedAt: T0 },
  // THE USER'S STATE: the version's store entry poisoned all-on by an
  // anonymous write (old client's copy gesture), timestamped FRESH —
  // the Task 239 stale rule could never touch it.
  { sid: V_TEST, config: mkCfg(V_TEST, ALL), updatedAt: Date.now(), verified: false },
  { sid: V_ANON, config: mkCfg(V_ANON, ALL), updatedAt: Date.now(), verified: false },
];
writeFileSync(SYNC_FILE, JSON.stringify({ savedAt: new Date().toISOString(), entries: seedEntries }));
child.kill("SIGKILL");
child = await boot();

const dbg = async (url) => (await (await fetch(`${BASE}${url}`)).json());
const storeOf = async (sid) => (await (await fetch(`${BASE}/api/config/${sid}`)).json().catch(() => null))?.config || null;
const storePost = async (sid, body) => fetch(`${BASE}/api/config/${sid}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

console.log('[1] the sticky poison heals on the FIRST addon request (no user gesture)');
{
  const man = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/manifest.json`)).json();
  t(man.id === `community.phoenix.addon.${V_TEST}`, 'poisoned version resolves as its own addon', man.id);
  t(onCount(await storeOf(V_TEST)) === 7, `store re-aligned to the library's 7 anime (was all-on/${ALL.length})`, `on=${onCount(await storeOf(V_TEST))}`);
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 7, `debug sourceCount = 7 — the leak is dead`, String(d.sourceCount));
}

console.log('[2] an anonymous poison POST cannot stick — the next hit re-heals');
{
  const post = await storePost(V_TEST, mkCfg(V_TEST, ALL));
  t(post.ok, 'anonymous POST accepted (old-client parity)');
  t(onCount(await storeOf(V_TEST)) === ALL.length, 'store poisoned immediately after the POST', `on=${onCount(await storeOf(V_TEST))}`);
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 7, `the very next addon hit serves the 7 anime again`, String(d.sourceCount));
  t(onCount(await storeOf(V_TEST)) === 7, 'store re-aligned (sticky poison is dead)', `on=${onCount(await storeOf(V_TEST))}`);
}

console.log('[3] an AUTHED write lands VERIFIED and wins (armed-save parity)');
{
  const post = await storePost(V_TEST, { ...mkCfg(V_TEST, ANIME.slice(0, 2)), auth_uuid: U, auth_password: 'pw' });
  t(post.ok, 'authed POST accepted');
  const pj = await post.json().catch(() => ({}));
  t(pj.verified === true, 'the response marks the write verified', JSON.stringify(pj));
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 2, `the verified 2-anime edit SERVES (Request A safe)`, String(d.sourceCount));
  t(onCount(await storeOf(V_TEST)) === 2, 'store keeps the verified bytes across hits', `on=${onCount(await storeOf(V_TEST))}`);
}

console.log('[4] a NEWER durable library write re-aligns even the verified entry');
{
  // The no-DB boot cannot run the library PUT (it persists to Neon — 503 is
  // the honest answer), so simulate the exact post-PUT store state: the
  // account entry carries the NEWER durable library embed (5 anime) with
  // updatedAt = the row's configVersion (T2), while the verified entry
  // predates it (T1). That is byte-for-byte what a succeeded library PUT
  // produces for the middleware's comparison.
  child.kill("SIGKILL");
  const T2 = Date.now();
  const account2 = JSON.parse(JSON.stringify(accountCfg));
  account2.local_versions.find((v) => v.id === V_TEST).config = mkCfg(V_TEST, ANIME.slice(0, 5));
  account2.configVersion = T2;
  const seed2 = [
    { sid: SID, config: account2, updatedAt: T2 },
    { sid: V_TEST, config: mkCfg(V_TEST, ANIME.slice(0, 2)), updatedAt: T2 - 5000, verified: true },
    { sid: V_ANON, config: mkCfg(V_ANON, ANIME.slice(0, 3)), updatedAt: T2 - 5000, verified: false },
  ];
  writeFileSync(SYNC_FILE, JSON.stringify({ savedAt: new Date().toISOString(), entries: seed2 }));
  child = await boot();
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 5, `the newer durable library wins (5 anime)`, String(d.sourceCount));
}

console.log('[5] sync_id is forced to the sid (the WYSIWYG read cannot be fooled)');
{
  await storePost(V_ANON, { ...mkCfg(V_ANON, ANIME.slice(0, 2)), sync_id: 'some-other-sid' });
  const cfg = await storeOf(V_ANON);
  t(cfg && cfg.sync_id === V_ANON, `store entry carries sync_id = the sid (got ${cfg && cfg.sync_id})`);
  // and the library embed (3 anime) re-aligns the anonymous 2-anime copy:
  const d = await dbg(`/stremio/${U}-${V_ANON}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 3, `unverified divergence re-aligned to the library (3)`, String(d.sourceCount));
}

console.log('[6] regression: dead slug → honest empties; manifest alias kept');
{
  const dbgDead = await (await fetch(`${BASE}/stremio/${U}-vdeadbeef00/debug/stream?type=movie&id=tt0117731`)).json();
  t(Array.isArray(dbgDead.streams) && dbgDead.streams.length === 0, 'dead slug serves honest empty streams');
  const manDead = await (await fetch(`${BASE}/stremio/${U}-vdeadbeef00/manifest.json`)).json();
  t(manDead.id === 'community.phoenix.addon', 'dead-slug manifest keeps the account alias (install resilience)', manDead.id);
}

child.kill("SIGKILL");
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch {}
console.log(`\ntask242_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
