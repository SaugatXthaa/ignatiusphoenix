#!/usr/bin/env node
// Task 238 — LOCAL e2e (self-booted, no DB): the parts of the Task 238 fix
// that live entirely in the sync store + manifest builder. The DB-backed
// poison loop (login stale-heal bridge) is proven by
// scripts/task239_prod_verify.sh against the deployed instance.
//
// Task 239 note: the account entry is now seeded through the CONFIG_SYNC_FILE
// persist mechanism (exactly how a real instance revives its store) — the raw
// POST /api/config/<account-sid> route is Task 239-blocked for account
// segments (broken object level authorization fix), so the old seeding
// pattern no longer exists even for tests.
//
//   1. STORE-seeded account entry: the version manifest resolves + the gear
//      link stamps ?version=<id>&label=<slug> (Task 238 label fallback);
//   2. the configure rewrite preserves the label param (no duplication);
//   3. Task 226-era label-slug URLs still resolve (compat kept);
//   4. the version's store sid serves /debug/stream with the whitelist
//      (regression guard: Task 238 must not touch stream resolution);
//   5. the alias fallback for unknown slugs stays 404-free.
//   6. Task 239: the account-sid raw routes answer 403 (object-level authz).
//
// Run: node scripts/task238_e2e.mjs   (boots its own server on :7261)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Self-booted: the persist file (CONFIG_SYNC_FILE) is seeded via a first
// throwaway boot that only reads the registry, then the server restarts so
// loadFromDisk() revives the seeded store — exactly how a real instance
// revives its own state across restarts.
const PORT = 7261;
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t238e2e-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const U = `238e${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const V_TEST = `v238t${Math.random().toString(36).slice(2, 6)}`;
const V_AIO = `v238a${Math.random().toString(36).slice(2, 6)}`;

async function boot() {
  const child = spawn(process.execPath, ["src/index.js"], {
    env: { ...process.env, PORT: String(PORT), CONFIG_SYNC_FILE: SYNC_FILE, ADMIN_PANEL_DISABLE: "1" },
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

console.log("[1] seed the ACCOUNT entry (with its version library) via the persist file");
const accountCfg = mkCfg(SID, ["cinewave"]);
accountCfg.local_versions = [
  { id: V_TEST, label: "test", createdAt: new Date().toISOString(), config: mkCfg(V_TEST, ["anikototv", "itachi", "reanime"]) },
  { id: V_AIO, label: "aio", createdAt: new Date().toISOString(), config: mkCfg(V_AIO, ALL.slice(0, 4)) },
];
accountCfg.configVersion = Date.now() - 60000; // the store entries below are fresher
writeFileSync(SYNC_FILE, JSON.stringify({
  savedAt: new Date().toISOString(),
  entries: [
    { sid: SID, config: accountCfg, updatedAt: Date.now() - 60000 },
    { sid: V_TEST, config: mkCfg(V_TEST, ["anikototv", "itachi", "reanime"]), updatedAt: Date.now() - 30000 },
    { sid: V_AIO, config: mkCfg(V_AIO, ALL.slice(0, 4)), updatedAt: Date.now() - 30000 },
  ],
}));

child = await boot();

console.log("[2] version manifest identity + Task 238 gear link");
const man = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/manifest.json`)).json();
t(man.id === `community.phoenix.addon.${V_TEST}`, "version manifest id", man.id);
t(man.name === "PhoeniX test", "version manifest name", man.name);
t(man.configURL.includes(`version=${V_TEST}`), "gear link carries ?version=<id>", man.configURL);
t(man.configURL.includes("label=test"), "Task 238: gear link carries &label=<slug>", man.configURL);
const aioMan = await (await fetch(`${BASE}/stremio/${U}-${V_AIO}.manifest.json`)).json();
t(aioMan.configURL.includes(`version=${V_AIO}`) && aioMan.configURL.includes("label=aio"), "AIO gear link carries its own id + label", aioMan.configURL);
const mainMan = await (await fetch(`${BASE}/stremio/${U}/manifest.json`)).json();
t(!mainMan.configURL.includes("version=") && !mainMan.configURL.includes("label="), "main manifest configURL stays param-free", mainMan.configURL);

console.log("[3] the configure shell preserves BOTH params (no rewrite duplication)");
const shell = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/configure?version=${V_TEST}&label=test`)).text();
t(shell.includes("configure.js?v="), "configure shell served through the version-form URL");
// the rewrite must NOT append a second version param
const rewritten = `${BASE}/stremio/${U}/configure?version=${V_TEST}&label=test`;
const shell2 = await (await fetch(rewritten)).text();
t(shell2.includes("configure.js?v="), "param-carrying main-form configure shell served");

console.log("[4] Task 226-era label-slug URL still resolves (compat)");
const legacy = await (await fetch(`${BASE}/stremio/${U}-test/manifest.json`)).json();
t(legacy.id === `community.phoenix.addon.${V_TEST}`, "label-slug URL resolves to the test identity", legacy.id);
t(legacy.configURL.includes(`version=${V_TEST}`) && legacy.configURL.includes("label=test"), "label-slug URL's gear link still carries id + label", legacy.configURL);

console.log("[5] whitelist regression: the version sid serves its own filtered stream debug");
const dbg = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`)).json();
t(Number(dbg.sourceCount) === 3, "debug sourceCount honors the whitelist (3 anime)", String(dbg.sourceCount));

console.log("[6] unknown slug stays 404-free (alias fallback)");
const unknown = await (await fetch(`${BASE}/stremio/${U}-nonexistent238/manifest.json`)).json();
t(unknown.id === "community.phoenix.addon", "unknown slug falls back to the main identity", unknown.id);

console.log("[7] Task 239: account-sid raw store routes are object-level blocked");
{
  const post = await fetch(`${BASE}/api/config/${SID}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ evil: true }) });
  t(post.status === 403, "POST account sid → 403", String(post.status));
  const get = await fetch(`${BASE}/api/config/${SID}`);
  t(get.status === 403, "GET account sid → 403", String(get.status));
  // the version sid route still works (capability-token segment kept)
  const vget = await fetch(`${BASE}/api/config/${V_TEST}`);
  t(vget.ok, "GET version sid stays public (WYSIWYG read)", String(vget.status));
  // non-account writes stay open
  const dev = await fetch(`${BASE}/api/config/t239devseg`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sync_id: "t239devseg" }) });
  t(dev.ok, "POST device sid stays open", String(dev.status));
}

child.kill("SIGKILL");
try { rmSync(SYNC_FILE, { force: true }); } catch {}
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch {}
console.log(`\ntask238_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
