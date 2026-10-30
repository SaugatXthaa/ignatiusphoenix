#!/usr/bin/env node
// Task 240 — LOCAL e2e for the per-version isolation contract (no DB; the
// DB-backed login/library journey is proven on prod by task240_prod_verify):
//
//   User: "Make only show and get configured as per the config version …
//   all the config version are just using main configured setting."
//
//   1. A version addon serves ONLY its own configured sources — the poisoned
//      store heals from the library embed (Task 239 rule re-asserted as the
//      baseline), the healthy store write wins, the MAIN account URL keeps
//      serving the main config, and every other version keeps its own set;
//   2. "Save into <version>" (the store POST the armed dashboard makes)
//      re-targets the addon's streams IMMEDIATELY — the version never
//      inherits the main config again;
//   3. FIX F: a stream/subtitles request on an UNRESOLVABLE version link
//      (deleted/renamed version, unknown slug) serves honest EMPTIES —
//      never the main install's config (the old alias);
//   4. the manifest keeps the Task 231 alias for install resilience;
//   5. the WYSIWYG read (GET /api/config/<vid>) returns exactly the bytes
//      the addon serves — the login reactivation applies what streams use.
//
// Run: node scripts/task240_journey_e2e.mjs   (boots its own server on :7263)

import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 7263;
const BASE = `http://localhost:${PORT}`;
const WORKDIR = mkdtempSync(join(tmpdir(), "t240journey-"));
const SYNC_FILE = join(WORKDIR, "sync.json");
let pass = 0, fail = 0;
const t = (ok, name, extra) => { if (ok) { pass++; console.log(`  ✓ ${name}`); } else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); } };

const U = `240a${Math.random().toString(16).slice(2, 6)}-22a2-4b33-8c44-d555e66677aa`.replace(/(.{8})(.+)/, (m, a, b) => a.length === 8 ? a + b : (a + "0").slice(0, 8) + b);
const SID = `u${U.replace(/-/g, "")}`;
const V_TEST = `v240t${Math.random().toString(36).slice(2, 8)}`;
const V_MS = `v240m${Math.random().toString(36).slice(2, 8)}`;
const DEAD_SLUG = `v240dead${Math.random().toString(36).slice(2, 6)}`;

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
  for (const q of ["res_480", "res_720", "res_1080", "res_1440", "res_2160"]) cfg[q] = "on";
  return cfg;
};
const onCount = (cfg) => Object.entries(cfg || {}).filter(([k, v]) => k.startsWith("source_") && v === "on").length;

// The user's account: main AIO (everything), a 4-anime Test, a 2-source M&S.
// The durable marker points at Test (their "Activated ✓" card).
const T1 = Date.now() - 60000;
const TEST_LIB = mkCfg(V_TEST, ["anikototv", "itachi", "reanime", "animesdigital"]);
const MS_LIB = mkCfg(V_MS, ["cinewave", "hdhub4uv2"]);
const accountCfg = {
  sync_id: SID, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}",
  configVersion: T1,
  local_versions: [
    { id: V_TEST, label: "test", createdAt: new Date().toISOString(), config: TEST_LIB },
    { id: V_MS, label: "movies series", createdAt: new Date().toISOString(), config: MS_LIB },
  ],
  activated_version_id: V_TEST,
};

const seedEntries = [
  { sid: SID, config: accountCfg, updatedAt: T1 },
  // POISONED Test store entry: the pre-238-era all-on copy (older than the
  // account's last save) — the addon served the MAIN config through it.
  { sid: V_TEST, config: mkCfg(V_TEST, ALL), updatedAt: T1 - 30000 },
];

writeFileSync(SYNC_FILE, JSON.stringify({ savedAt: new Date().toISOString(), entries: seedEntries }));
child = await boot();

const dbg = async (url) => (await (await fetch(`${BASE}${url}`)).json());
const storeOf = async (sid) => (await (await fetch(`${BASE}/api/config/${sid}`)).json().catch(() => null))?.config || null;

console.log("[1] the poisoned Test addon heals + serves ONLY its own 4 anime");
{
  const man = await (await fetch(`${BASE}/stremio/${U}-${V_TEST}/manifest.json`)).json();
  t(man.id === `community.phoenix.addon.${V_TEST}`, "Test resolves as its OWN addon", man.id);
  t(man.name === "PhoeniX test", "Test advertises the version name", man.name);
  t(/\?version=/.test(man.configURL || ""), "Test's gear link carries the version identity", man.configURL);
  t(onCount(await storeOf(V_TEST)) === 4, "poisoned store healed to the library's 4 anime");
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 4, `Test debug sourceCount = 4 (was all-on/${ALL.length})`, String(d.sourceCount));
}

console.log("[2] per-version isolation — each addon serves its OWN set, main keeps main");
{
  const dTest = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  const dMs = await dbg(`/stremio/${U}-${V_MS}/debug/stream?type=movie&id=tt0117731`);
  const dMain = await dbg(`/stremio/${U}/debug/stream?type=movie&id=tt0117731`);
  t(Number(dTest.sourceCount) === 4, `Test = 4 (own anime set)`, String(dTest.sourceCount));
  t(Number(dMs.sourceCount) === 2, `M&S = 2 (own mainstream set)`, String(dMs.sourceCount));
  t(Number(dMain.sourceCount) === ALL.length, `main account URL = all ${ALL.length} (AIO untouched)`, String(dMain.sourceCount));
  const man = await (await fetch(`${BASE}/stremio/${U}-${V_MS}/manifest.json`)).json();
  t(man.id === `community.phoenix.addon.${V_MS}` && man.name === "PhoeniX movies series",
    "M&S resolves under its own identity too", `${man.id} / ${man.name}`);
}

console.log("[3] Save-into-version (the armed dashboard's store POST) re-targets streams immediately");
{
  const healthy = mkCfg(V_TEST, ["anikototv", "reanime"]); // the user's edit: 2 anime
  const post = await fetch(`${BASE}/api/config/${V_TEST}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    // Task 242: the dashboard's armed save sends the account verification —
    // the entry lands VERIFIED and wins over the library embed (the direct
    // anonymous POST of the old contract is now healable by design).
    body: JSON.stringify({ ...healthy, auth_uuid: U, auth_password: 'pw-240' }),
  });
  t(post.ok, "version store POST accepted (Task 240 armed-save contract)");
  const d = await dbg(`/stremio/${U}-${V_TEST}/debug/stream?type=movie&id=tt0117731`);
  t(Number(d.sourceCount) === 2, `Test now serves the EDITED 2-anime set (was 4)`, String(d.sourceCount));
  const dMs = await dbg(`/stremio/${U}-${V_MS}/debug/stream?type=movie&id=tt0117731`);
  t(Number(dMs.sourceCount) === 2 && (await storeOf(V_MS)) && onCount(await storeOf(V_MS)) === 2,
    "M&S untouched by the Test save (no cross-version bleed)");
  const dMain = await dbg(`/stremio/${U}/debug/stream?type=movie&id=tt0117731`);
  t(Number(dMain.sourceCount) === ALL.length, "main config untouched by the Test save");
}

console.log("[4] FIX F — an unresolvable version link serves honest EMPTIES, never the main config");
{
  const deadStream = await fetch(`${BASE}/stremio/${U}-${DEAD_SLUG}/stream/movie/tt0117731.json`);
  const deadBody = await deadStream.json().catch(() => null);
  t(deadStream.ok && deadBody && Array.isArray(deadBody.streams) && deadBody.streams.length === 0,
    "dead version slug stream = {streams:[]} (not the main config)", JSON.stringify(deadBody).slice(0, 80));
  const deadSub = await fetch(`${BASE}/stremio/${U}-${DEAD_SLUG}/subtitles/movie/tt0117731.json`);
  const deadSubBody = await deadSub.json().catch(() => null);
  t(deadSub.ok && deadSubBody && Array.isArray(deadSubBody.subtitles) && deadSubBody.subtitles.length === 0,
    "dead version slug subtitles = {subtitles:[]}", JSON.stringify(deadSubBody).slice(0, 80));
  const deadDbg = await fetch(`${BASE}/stremio/${U}-${DEAD_SLUG}/debug/stream?type=movie&id=tt0117731`);
  const deadDbgBody = await deadDbg.json().catch(() => null);
  t(deadDbg.ok && deadDbgBody && Array.isArray(deadDbgBody.streams) && deadDbgBody.streams.length === 0,
    "dead version slug debug/stream = {streams:[]}", JSON.stringify(deadDbgBody).slice(0, 80));
  // the manifest keeps the Task 231 alias (install resilience — never 404)
  const deadMan = await (await fetch(`${BASE}/stremio/${U}-${DEAD_SLUG}/manifest.json`)).json();
  t(deadMan.id === "community.phoenix.addon", "dead version manifest aliases the canonical install (Task 231 kept)", deadMan.id);
}

console.log("[5] WYSIWYG — the reactivation read returns exactly the bytes the addon serves");
{
  const read = await (await fetch(`${BASE}/api/config/${V_TEST}`)).json();
  t(read.ok && read.config && read.config.sync_id === V_TEST, "GET /api/config/<vid> validates the sync id");
  t(onCount(read.config) === 2, "the reactivation would apply the served 2-anime set (WYSIWYG)");
}

child.kill("SIGKILL");
try { rmSync(SYNC_FILE, { force: true }); } catch {}
try { rmSync(WORKDIR, { recursive: true, force: true }); } catch {}
console.log(`\ntask240_journey_e2e: ${pass} pass / ${fail} fail`);
process.exit(fail ? 1 : 0);
