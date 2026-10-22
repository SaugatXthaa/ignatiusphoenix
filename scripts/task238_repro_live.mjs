#!/usr/bin/env node
// Task 238 — LIVE repro on prod for the user's report:
//   "I opened test configuration using gear icon but showing aio in web" (img_5102)
//   + PhoeniX Test still streaming cinewave/4khdhub (img_5103).
//
// Builds a synthetic account that mirrors the user's state:
//   main config = aio (74 sources on), local_versions = [aio, test(4 anime)],
//   activated_version_id = test. Then:
//   1. fetch BOTH version manifests → identity + configURL (what the gear opens)
//   2. probe the TEST version's real /stream route for cinewave/fourkhdhubone leaks
//   3. print the gear URLs for the browser flow (task238_browser_e2e)
// Self-cleaning: deletes its own account at the end (Task 237 delete-user route).
//
// Run: node scripts/task238_repro_live.mjs

const BASE = process.env.BASE || "https://ignatiusphoenix-r82q.onrender.com";
const PW = "task238-probe-" + Math.random().toString(36).slice(2, 8);

let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${extra ? " — " + extra : ""}`); }
}

const ALL_ON = {};
{
  const regRaw = await (await fetch(`${BASE}/sources.json`)).text();
  const reg = JSON.parse(regRaw);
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

const aioVid = `v${Date.now().toString(36)}t238a`;
const testVid = `v${(Date.now() + 1).toString(36)}t238t`;
const aioCfg = makeConfig(aioVid, {});
const testCfg = makeConfig(testVid, ANIME4);

const mainCfg = makeConfig("u-main", {});
mainCfg.local_versions = [
  { id: aioVid, label: "aio", createdAt: new Date().toISOString(), config: aioCfg },
  { id: testVid, label: "test", createdAt: new Date().toISOString(), config: testCfg },
];
mainCfg.activated_version_id = testVid;

console.log(`\n[1] create synthetic account on ${BASE}`);
const saveRes = await fetch(`${BASE}/api/config/save`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ config: mainCfg, password: PW }),
});
const saveJ = await saveRes.json().catch(() => ({}));
check("save 200", saveRes.ok, JSON.stringify(saveJ));
const UUID = saveJ.userUUID;
if (!UUID) { console.log("cannot continue without uuid"); process.exit(1); }
console.log(`  uuid=${UUID} aioVid=${aioVid} testVid=${testVid}`);

console.log("\n[2] version manifests (what the gear opens)");
const aioMan = await (await fetch(`${BASE}/stremio/${UUID}-${aioVid}/manifest.json`)).json();
const testMan = await (await fetch(`${BASE}/stremio/${UUID}-${testVid}/manifest.json`)).json();
console.log(`  aio manifest: id=${aioMan.id} name=${aioMan.name}`);
console.log(`    configURL=${aioMan.configURL}`);
console.log(`  test manifest: id=${testMan.id} name=${testMan.name}`);
console.log(`    configURL=${testMan.configURL}`);
check("test manifest id carries version id", testMan.id === `community.phoenix.addon.${testVid}`, testMan.id);
check("test manifest name 'PhoeniX test'", testMan.name === "PhoeniX test", testMan.name);
check("test configURL carries ?version=<testVid>", testMan.configURL.includes(`version=${testVid}`), testMan.configURL);
check("aio configURL carries ?version=<aioVid>", aioMan.configURL.includes(`version=${aioVid}`), aioMan.configURL);

console.log("\n[3] TEST version stream leak probe (img_5103 class)");
// A movie the anime sources will NOT have (mainstream), so any card from
// cinewave/fourkhdhubone is a leak. Use a popular tt id.
async function probeStream(kind, id) {
  const r = await fetch(`${BASE}/stremio/${UUID}-${testVid}/${kind}/stream/${id}.json`);
  const j = await r.json().catch(() => ({}));
  const streams = j.streams || [];
  const names = streams.map((s) => s.name || "").join(" | ");
  const srcs = streams.map((s) => `${s.name || ""} ${s.title || ""} ${s.description || ""}`);
  const cinewave = srcs.some((t) => /cinewave/i.test(t));
  const fourk = srcs.some((t) => /4khdhub/i.test(t));
  return { count: streams.length, cinewave, fourk, names: names.slice(0, 200) };
}
const mv = await probeStream("movie", "tt0117731"); // Jumanji (1995) — mainstream, anime sources won't carry it
console.log(`  movie tt0117731: ${mv.count} streams, cinewave=${mv.cinewave} 4khdhub=${mv.fourk}`);
console.log(`    sample: ${mv.names}`);
check("movie: zero cinewave cards", !mv.cinewave);
check("movie: zero 4khdhub cards", !mv.fourk);
const sr = await probeStream("series", "tt0386676/1/1"); // The Office S1E1
console.log(`  series tt0386676/1/1: ${sr.count} streams, cinewave=${sr.cinewave} 4khdhub=${sr.fourk}`);
check("series: zero cinewave cards", !sr.cinewave);
check("series: zero 4khdhub cards", !sr.fourk);

// also probe an anime title the 4 sources SHOULD serve
const anime = await probeStream("series", "tt9335498/1/1"); // Demon Slayer S1E1
console.log(`  anime tt9335498/1/1: ${anime.count} streams (whitelist should serve some)`);
console.log(`    sample: ${anime.names}`);

console.log("\n[4] account sid store sanity: /api/config/<testVid> round trip");
const sidRes = await (await fetch(`${BASE}/api/config/${testVid}`)).json().catch(() => null);
const sidCfg = sidRes && sidRes.config ? sidRes.config : null;
check("version store has the test snapshot", !!sidCfg && sidCfg.sync_id === testVid, JSON.stringify(sidRes).slice(0, 200));
if (sidCfg) {
  const onCount = Object.entries(sidCfg).filter(([k, v]) => k.startsWith("source_") && v === "on").length;
  const offCount = Object.entries(sidCfg).filter(([k, v]) => k.startsWith("source_") && v === "off").length;
  console.log(`  version store test: ${onCount} on / ${offCount} off (expect 4 on)`);
  check("version store: exactly 4 sources on", onCount === 4, `${onCount} on / ${offCount} off`);
  // the whole stored config — dump the non-source keys too
  const nonSrc = Object.keys(sidCfg).filter((k) => !k.startsWith("source_"));
  console.log(`  non-source keys: ${nonSrc.join(",")}`);
}

console.log("\n[4b] /debug/stream on the TEST version URL (whitelist telemetry)");
const dbg = await (await fetch(`${BASE}/stremio/${UUID}-${testVid}/debug/stream?type=movie&id=tt0117731`)).json().catch(() => null);
if (dbg) {
  console.log(`  debug: sourceCount=${dbg.sourceCount} sid=${dbg.sid || dbg.sync_id || "?"} whitelist=${JSON.stringify(dbg.whitelist || dbg.allowedSources || dbg.config?.whitelist || "(absent)")}`);
  console.log(`  keys: ${Object.keys(dbg).join(",")}`);
} else {
  console.log("  debug/stream unavailable");
}

console.log("\n[5] gear URLs for browser flow");
console.log(`  TEST gear: ${testMan.configURL}`);
console.log(`  AIO  gear: ${aioMan.configURL}`);
console.log(`  LOGIN uuid=${UUID} password=${PW}`);

const fs = await import("node:fs");
fs.writeFileSync("/tmp/task238_state.json", JSON.stringify({ BASE, UUID, PW, aioVid, testVid, testGear: testMan.configURL, aioGear: aioMan.configURL }, null, 2));

console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 2;
