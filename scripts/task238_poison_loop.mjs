#!/usr/bin/env node
// Task 238 — POISON-LOOP repro: rebuild the user's exact durable state and
// walk the gear flow to prove the re-poisoning loop:
//   library.test = ALL-ON (poisoned Task-234-era bytes)
//   store.test   = 4-on   (healthy — what saveChangesToVersion POSTed)
//   main config  = 4-anime (user saved while test was activated)
//   activated_version_id = aio (the "showing aio" marker)
// Then: GET /api/config/load (the login bridge) and check what the store
// holds AFTER — if the bridge stomped store.test with library.test, the
// Test addon streams cinewave again on every login (the user's loop).
//
// Run: node scripts/task238_poison_loop.mjs

const BASE = process.env.BASE || "https://ignatiusphoenix-r82q.onrender.com";
const PW = "task238-poison-" + Math.random().toString(36).slice(2, 8);

const ALL_ON = {};
{
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const list = Array.isArray(reg) ? reg : (reg.sources || []);
  for (const id of list) ALL_ON[`source_${id.id}`] = "on";
}
const ANIME4 = { source_anikototv: "on", source_animesdigital: "on", source_itachi: "on", source_reanime: "on" };
function makeConfig(syncId, sourceMap) {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const [k, v] of Object.entries(ALL_ON)) cfg[k] = sourceMap[k] === "on" ? "on" : "off";
  for (const q of ["res_480", "res_720", "res_1080", "res_1440", "res_2160"]) cfg[q] = "on";
  return cfg;
}

const aioVid = `v${Date.now().toString(36)}p238a`;
const testVid = `v${(Date.now() + 1).toString(36)}p238t`;

// user state: main = 4-anime (saved while test activated), library test = poisoned all-on
const mainCfg = makeConfig("u-main", ANIME4);
mainCfg.local_versions = [
  { id: aioVid, label: "aio", createdAt: new Date().toISOString(), config: makeConfig(aioVid, {}) },
  { id: testVid, label: "test", createdAt: new Date().toISOString(), config: makeConfig(testVid, {}) }, // POISONED (all-on)
];
mainCfg.activated_version_id = aioVid; // "showing aio" marker

console.log("[1] create account with user-mirrored state");
const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log("save failed", saveJ); process.exit(1); }
console.log(`  uuid=${UUID} testVid=${testVid}`);

// the healthy store copy: what saveChangesToVersion would have POSTed earlier
const goodTest = makeConfig(testVid, ANIME4);
const postRes = await fetch(`${BASE}/api/config/${testVid}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(goodTest),
});
console.log(`[2] healthy store POST store.test=4on → ${postRes.ok ? "ok" : postRes.status}`);

async function storeSources(vid, tag) {
  const j = await (await fetch(`${BASE}/api/config/${vid}`)).json().catch(() => null);
  const cfg = j && j.config;
  if (!cfg) { console.log(`  ${tag}: (absent)`); return null; }
  const on = Object.entries(cfg).filter(([k, v]) => k.startsWith("source_") && v === "on").length;
  console.log(`  ${tag}: ${on} sources on`);
  return on;
}

console.log("[3] store state BEFORE login");
const before = await storeSources(testVid, "store.test");

console.log("[4] LOGIN (POST /api/config/load) — the load-route bridge runs");
const loadRes = await fetch(`${BASE}/api/config/load/${UUID}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: PW }),
});
const loadJ = await loadRes.json().catch(() => null);
console.log(`  load ${loadRes.ok ? "ok" : loadRes.status}`);
const libTest = (loadJ?.config?.local_versions || []).find((v) => v.id === testVid);
console.log(`  library.test (from Neon): ${Object.entries(libTest?.config || {}).filter(([k, v]) => k.startsWith("source_") && v === "on").length} sources on`);

console.log("[5] store state AFTER login — did the bridge stomp the healthy copy?");
const after = await storeSources(testVid, "store.test");

console.log(`\nVERDICT: before=${before} after=${after}`);
if (before === 4 && after === (Object.keys(ALL_ON).length)) {
  console.log("  ☠ POISON LOOP CONFIRMED: the login bridge stomped the healthy store copy with the poisoned library bytes.");
  console.log("    Every gear→login re-poisons the version the addon serves until a manual heal lands.");
} else if (before === 4 && after === 4) {
  console.log("  ✓ store copy survived the login bridge.");
} else {
  console.log("  ? unexpected state — investigate");
}

const fs = await import("node:fs");
fs.writeFileSync("/tmp/task238_poison_state.json", JSON.stringify({ BASE, UUID, PW, aioVid, testVid, before, after }, null, 2));
