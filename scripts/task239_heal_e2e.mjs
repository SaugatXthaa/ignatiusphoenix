#!/usr/bin/env node
// Task 239 — LOCAL e2e for the stale-store HEAL (no DB; the DB-backed login
// heal is proven on prod by task239_prod_verify.sh):
//
//   Accounts poisoned by the PRE-238 full-overwrite era still carry poisoned
//   per-version store entries (the durable cinewave-leak: the addon serves
//   exactly those bytes, and the Task 238 absent-only bridge preserved them
//   forever). The heal rule: a store entry OLDER than the account row's own
//   configVersion (stamped Date.now() by every save/update/library-PUT) can
//   only be a poison leftover — the addon path (resolveAccountVersion) and
//   the login path (bridgeVersionsIntoStore staleBefore) overwrite it from
//   the library embed. Entries written AFTER the last account save ("Save
//   this change" / the Task 235 follow POSTed them) stay untouched.
//
//   1. poisoned entry (updatedAt < account configVersion) → healed to the
//      library embed on the FIRST version-URL hit (manifest + debug/stream);
//   2. fresh entry (updatedAt > configVersion, "Save this change" bytes) →
//      NEVER healed — the freshest user write wins;
//   3. legacy account without an epoch-ms configVersion → conservative
//      no-op (the poisoned entry survives, old semantics kept).
//
// Run: node scripts/task239_heal_e2e.mjs   (boots its own server on :7262)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7262;
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t239heal-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const U = `239a${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const V_POISON = `v239p${Math.random().toString(36).slice(2, 8)}`;
const V_FRESH = `v239f${Math.random().toString(36).slice(2, 8)}`;
const V_LEGACY = `v239l${Math.random().toString(36).slice(2, 8)}`;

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
child.kill("SIGKILL");
await new Promise((r) => setTimeout(r, 500));

const mkCfg = (syncId, onIds) => {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const id of ALL) cfg[`source_${id}`] = onIds.includes(id) ? "on" : "off";
  return cfg;
};
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith("source_") && v === "on").length;

const T1 = Date.now() - 60000;              // the account's last save
const library = {
  [V_POISON]: mkCfg(V_POISON, ["anikototv", "itachi", "reanime"]),   // user's configured 3
  [V_FRESH]: mkCfg(V_FRESH, ALL),                                    // library copy (older than the store)
  [V_LEGACY]: mkCfg(V_LEGACY, ["anikototv", "itachi", "reanime"]),
};
const accountCfg = {
  sync_id: SID, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}",
  configVersion: T1,
  local_versions: Object.entries(library).map(([id, cfg]) => ({ id, label: id.slice(4), createdAt: new Date().toISOString(), config: cfg })),
};

const seedEntries = [
  { sid: SID, config: accountCfg, updatedAt: T1 },
  // POISONED: all-on copy written by the old buggy era BEFORE the last save
  { sid: V_POISON, config: mkCfg(V_POISON, ALL), updatedAt: T1 - 30000 },
  // FRESH: a VERIFIED armed-save write (password-proved — Task 242) landed
  // 2 sources AFTER the last account write — must win over the library
  { sid: V_FRESH, config: mkCfg(V_FRESH, ["animesdigital", "reanime"]), updatedAt: T1 + 30000, verified: true },
  // LEGACY: poisoned + unverified on an account without an epoch
  // configVersion — Task 242 heals it anyway (the conservative no-op class
  // kept the user's own legacy-era poison alive; that is exactly the leak).
  { sid: V_LEGACY, config: mkCfg(V_LEGACY, ALL), updatedAt: T1 - 30000 },
];
// A SECOND account without an epoch configVersion (the legacy-row class):
// its poisoned version store entry is UNVERIFIED, so Task 242 re-aligns it to
// the library embed on the first version-URL hit regardless of the row's age.
{
  const U2 = `239b${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
  const legacySid = `u${U2.replace(/-/g, "")}`;
  const legacyAccount = { ...accountCfg, sync_id: legacySid, local_versions: accountCfg.local_versions.filter((v) => v.id === V_LEGACY) };
  delete legacyAccount.configVersion;
  seedEntries.splice(1, 0, { sid: legacySid, config: legacyAccount, updatedAt: T1 });
  globalThis.__legacySid = legacySid;
  globalThis.__legacyUuid = U2;
}

writeFileSync(SYNC_FILE, JSON.stringify({ savedAt: new Date().toISOString(), entries: seedEntries }));
child = await boot();

console.log("[1] poisoned version store entry heals on the first version-URL hit");
{
  const man = await (await fetch(`${BASE}/stremio/${U}-${V_POISON}/manifest.json`)).json();
  t(man.id === `community.phoenix.addon.${V_POISON}`, "poisoned version resolves (manifest)", man.id);
  const store = await (await fetch(`${BASE}/api/config/${V_POISON}`)).json().catch(() => null);
  t(onCount(store?.config) === 3, `store healed to the library's 3 sources (was all-on/${ALL.length})`, `on=${onCount(store?.config)}`);
  const dbg = await (await fetch(`${BASE}/stremio/${U}-${V_POISON}/debug/stream?type=movie&id=tt0117731`)).json();
  t(Number(dbg.sourceCount) === 3, "debug sourceCount = 3 (healed, no cinewave whitelist)", String(dbg.sourceCount));
}

console.log("[2] VERIFIED post-save store entry is NEVER healed (armed-save parity)");
{
  const store = await (await fetch(`${BASE}/api/config/${V_FRESH}`)).json().catch(() => null);
  t(onCount(store?.config) === 2, "verified 2-source entry survives untouched", `on=${onCount(store?.config)}`);
  const dbg = await (await fetch(`${BASE}/stremio/${U}-${V_FRESH}/debug/stream?type=movie&id=tt0117731`)).json();
  t(Number(dbg.sourceCount) === 2, "debug sourceCount = 2 (the password-proved write wins)", String(dbg.sourceCount));
}

console.log("[3] legacy account (no epoch configVersion): UNVERIFIED poison heals too");
{
  const legacyUuid = globalThis.__legacyUuid;
  const man = await (await fetch(`${BASE}/stremio/${legacyUuid}-${V_LEGACY}/manifest.json`)).json();
  t(man.id === `community.phoenix.addon.${V_LEGACY}`, "legacy-account version resolves", man.id);
  const store = await (await fetch(`${BASE}/api/config/${V_LEGACY}`)).json().catch(() => null);
  t(onCount(store?.config) === 3, "legacy poisoned entry healed from the library (Task 242: unverified never wins)", `on=${onCount(store?.config)}`);
}

console.log("[4] healing is idempotent — second hit keeps the healed bytes");
{
  await (await fetch(`${BASE}/stremio/${U}-${V_POISON}/manifest.json`)).text();
  const store = await (await fetch(`${BASE}/api/config/${V_POISON}`)).json().catch(() => null);
  t(onCount(store?.config) === 3, "second hit: still the healed 3-source copy", `on=${onCount(store?.config)}`);
}

child.kill("SIGKILL");
try { rmSync(SYNC_FILE, { force: true }); } catch {}
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch {}
console.log(`\ntask239_heal_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
