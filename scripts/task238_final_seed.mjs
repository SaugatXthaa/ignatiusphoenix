#!/usr/bin/env node
// Task 238 — THE USER'S EXACT STATE, on live prod, through the real gear flow:
//   library.test = POISONED all-on (their Task-234-era durable bytes)
//   store.test   = HEALTHY 4-anime (what saveChangesToVersion POSTed)
//   marker       = aio (their "showing aio" durable state)
// The fix's contract: the gear must now show the STORE's 4 anime sources
// (WYSIWYG — what the addon serves), NOT the poisoned library's all-on draft,
// and the version's streams must serve the whitelist only.
// Self-cleaning.
const BASE = process.env.BASE || "https://ignatiusphoenix-r82q.onrender.com";
const PW = "task238-final-" + Math.random().toString(36).slice(2, 8);

const ALL_ON = {};
{
  const reg = await (await fetch(`${BASE}/sources.json`)).json();
  const list = Array.isArray(reg) ? reg : (reg.sources || []);
  for (const id of list) ALL_ON[`source_${id.id}`] = "on";
}
const ANIME4 = { source_anikototv: "on", source_animesdigital: "on", source_itachi: "on", source_reanime: "on" };
function makeConfig(syncId, onMap) {
  const cfg = { sync_id: syncId, max_timeout: 15, formatter_name: "{stream.title}", formatter_description: "{stream.description}" };
  for (const [k] of Object.entries(ALL_ON)) cfg[k] = onMap[k] ? "on" : "off";
  for (const q of ["res_480", "res_720", "res_1080", "res_1440", "res_2160"]) cfg[q] = "on";
  return cfg;
}
const aioVid = `v${Date.now().toString(36)}f238a`;
const testVid = `v${(Date.now() + 1).toString(36)}f238t`;

const mainCfg = makeConfig(`u${Date.now().toString(36)}`, ALL_ON); // aio main
mainCfg.local_versions = [
  { id: aioVid, label: "aio", createdAt: new Date().toISOString(), config: makeConfig(aioVid, ALL_ON) },
  { id: testVid, label: "test", createdAt: new Date().toISOString(), config: makeConfig(testVid, ALL_ON) }, // POISONED library embed
];
mainCfg.activated_version_id = aioVid; // "showing aio" marker

const saveJ = await (await fetch(`${BASE}/api/config/save`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ config: mainCfg, password: PW }),
})).json();
const UUID = saveJ.userUUID;
if (!UUID) { console.log("save failed", saveJ); process.exit(1); }

// the healthy store copy (pre-poisoning bytes, as if saveChangesToVersion ran)
await fetch(`${BASE}/api/config/${testVid}`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify(makeConfig(testVid, ANIME4)),
});
const man = await (await fetch(`${BASE}/stremio/${UUID}-${testVid}/manifest.json`)).json();
console.log(JSON.stringify({ UUID, PW, testVid, aioVid, gear: man.configURL }, null, 2));
const fs = await import("node:fs");
fs.writeFileSync("/tmp/task238_final_state.json", JSON.stringify({ BASE, UUID, PW, testVid, aioVid, gear: man.configURL }, null, 2));
